// Main-process side of the newer Syllorbit features: screen context capture,
// auto-learning corrections, Undo AI edit, transforms, the floating-bar
// language switch, Esc to cancel, and the scratchpad. Kept apart from
// main.cjs so each piece can be tested with fakes.

const { learnCorrections } = require('./correction-learning.cjs');
const { listTransforms, resolveTransform } = require('./transforms.cjs');

const CONTEXT_TTL_MS = 10 * 60 * 1000;
const LEARN_CHECKS_MS = [8000, 20000, 45000];
const UNDO_AI_ACCELERATOR = 'Alt+Shift+X';
const TRANSFORM_ACCELERATOR = 'Alt+Shift+T';
const SCRATCHPAD_ACCELERATOR = 'Alt+Shift+N';

function languageLabel(code) {
  return !code || code === 'auto' ? 'AUTO' : String(code).slice(0, 3).toUpperCase();
}

function createFlowFeatures(deps) {
  const {
    globalShortcut, readContext, sendUndo, textInserter, writing = null, pipeline, getSettings, updateSettings,
    getHistory, scratchpad, rewrite, captureSelection, indicator, notify, sendToRenderer,
    sendRecordingCommand, showScratchpad, diagnostic = () => {}, setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout, now = () => Date.now(),
  } = deps;
  let screenContext = null;
  let capturing = null;
  let escRegistered = false;
  const registered = new Map();
  const learnTimers = new Set();
  let settingsCache = null;
  let transformBusy = false;

  // ---- Screen context (Tier 2: context awareness) -------------------------
  async function captureContext() {
    const prefs = settingsCache || await getSettings();
    if (prefs.contextAwareness === false) { screenContext = null; return null; }
    const run = (async () => {
      try {
        const value = await readContext();
        if (!value || value.password) return null;
        return { process: String(value.process || ''), title: String(value.title || ''), text: typeof value.text === 'string' ? value.text.slice(-4000) : '', at: now() };
      } catch { return null; }
    })();
    capturing = run;
    const value = await run;
    if (capturing === run) { screenContext = value; capturing = null; }
    return value;
  }

  let fullNoticeShown = false;

  function takeScreenContext() {
    const value = screenContext;
    screenContext = null;
    if (!value || now() - value.at > CONTEXT_TTL_MS) return null;
    return value;
  }

  // ---- Recording lifecycle --------------------------------------------------
  function onIndicatorState(state, variant) {
    if (state === 'recording') {
      if (variant !== 'command') void captureContext();
      setEscape(Boolean(settingsCache ? settingsCache.escToCancel !== false : true));
    } else if (state !== 'recording') {
      setEscape(false);
    }
  }

  function setEscape(enabled) {
    try {
      if (enabled && !escRegistered) {
        escRegistered = globalShortcut.register('Escape', () => {
          setEscape(false);
          sendRecordingCommand('cancel');
          notify({ title: 'Dictation cancelled', body: 'Transcribe it anyway?', accept: 'Transcribe', onClick: () => sendRecordingCommand('undo-cancel') });
          diagnostic('dictation.esc-cancel', 'info', { result: 'cancelled' });
        });
      } else if (!enabled && escRegistered) {
        globalShortcut.unregister('Escape');
        escRegistered = false;
      }
    } catch { escRegistered = false; }
  }

  // ---- Auto-learn dictionary from corrections (Tier 1) ----------------------
  async function applyLearned(pairs, appName) {
    const prefs = await getSettings();
    const vocabulary = prefs.vocabulary.slice();
    const replacements = prefs.replacements.slice();
    const learned = prefs.learnedWords.slice();
    const added = [];
    for (const { from, to } of pairs) {
      if (!vocabulary.some(item => item.toLocaleLowerCase() === to.toLocaleLowerCase())) vocabulary.push(to);
      if (!replacements.some(item => item.from.toLocaleLowerCase() === from.toLocaleLowerCase())) replacements.push({ from, to });
      if (learned.some(item => item.from.toLocaleLowerCase() === from.toLocaleLowerCase() && item.to === to)) continue;
      learned.unshift({ from, to, at: now(), app: appName || '' });
      added.push({ from, to });
    }
    if (!added.length) return [];
    // A full dictionary never drops one of the user's own words to learn another.
    if (vocabulary.length > 200 || replacements.length > 200) {
      diagnostic('dictionary.full', 'warn', { words: prefs.vocabulary.length, replacements: prefs.replacements.length });
      if (!fullNoticeShown) { fullNoticeShown = true; notify({ title: 'Your dictionary is full', body: 'Remove a few words in Dictionary so Syllorbit can learn new ones.' }); }
      return [];
    }
    const next = await updateSettings({ vocabulary, replacements, learnedWords: learned.slice(0, 50) });
    settingsCache = next;
    sendToRenderer('flow:event', { type: 'learned', words: added, settings: next });
    return added;
  }

  function watchCorrections(insertedText, appProcess, historyId) {
    const prefs = settingsCache;
    if (prefs && (prefs.autoLearnWords === false || prefs.contextAwareness === false)) return;
    if (typeof insertedText !== 'string' || !insertedText.trim() || insertedText.length > 4000) return;
    const seen = new Set();
    let stopped = false;
    for (const delay of LEARN_CHECKS_MS) {
      const timer = setTimeoutFn(async () => {
        learnTimers.delete(timer);
        if (stopped) return;
        try {
          const value = await readContext();
          if (!value || value.password || typeof value.text !== 'string') return;
          if (appProcess && value.process && value.process !== appProcess) { stopped = true; return; }
          const current = await getSettings();
          const pairs = learnCorrections(insertedText, value.text, current.vocabulary).filter(pair => !seen.has(`${pair.from}\u0000${pair.to}`));
          if (!pairs.length) return;
          pairs.forEach(pair => seen.add(`${pair.from}\u0000${pair.to}`));
          const added = await applyLearned(pairs, appProcess);
          if (added.length && historyId) await getHistory()?.noteCorrections?.(historyId, added.length);
          if (added.length) diagnostic('dictionary.auto-learned', 'info', { count: added.length });
        } catch { /* the field may be gone; nothing to learn */ }
      }, delay);
      timer?.unref?.();
      learnTimers.add(timer);
    }
  }

  async function afterInsert(text) {
    if (typeof text !== 'string' || text !== pipeline.lastText()) return;
    let app = null;
    try { app = await readContext(); } catch { app = null; }
    if (app && app.password) return;
    watchCorrections(text, app ? String(app.process || '') : '', pipeline.lastHistoryId());
  }

  async function undoLearned(from, to) {
    const prefs = await getSettings();
    const next = await updateSettings({
      vocabulary: prefs.vocabulary.filter(item => item !== to || prefs.learnedWords.filter(entry => entry.to === to).length > 1),
      replacements: prefs.replacements.filter(item => !(item.from.toLocaleLowerCase() === String(from).toLocaleLowerCase() && item.to === to)),
      learnedWords: prefs.learnedWords.filter(item => !(item.from === from && item.to === to)),
    });
    settingsCache = next;
    return next;
  }

  // ---- Undo AI edit (Tier 1) -------------------------------------------------
  async function undoAIEdit() {
    const last = pipeline.lastUnpolished();
    if (!last || pipeline.lastText() !== last.polished) {
      notify({ title: 'Nothing to undo', body: 'The last insertion was not edited by AI.' });
      return { undone: false };
    }
    // Undo is a keystroke for whatever is in front, so it is only sent to the
    // field that received the text.
    if (writing && !(await writing.stillAtLast())) {
      notify({ title: 'Go back to the text first', body: 'Undo works in the field where the text was pasted.' });
      return { undone: false };
    }
    await sendUndo();
    await new Promise(resolve => setTimeoutFn(resolve, 180));
    if (writing) { if (!(await writing.deliverHere(last.original)).inserted) return { undone: false }; } else await textInserter.insert(last.original);
    pipeline.rememberText(last.original);
    pipeline.clearUnpolished();
    diagnostic('dictation.undo-ai-edit', 'info', { result: 'success' });
    return { undone: true };
  }

  // ---- Transforms (Tier 1) ---------------------------------------------------
  async function runTransform(id, text, context) {
    const prefs = await getSettings();
    if (!prefs.aiProviderId) throw new Error('Add an AI provider in Settings to use transforms');
    const transform = resolveTransform(id || prefs.defaultTransformId, prefs.transforms) || resolveTransform('polish');
    const result = await rewrite(prefs.aiProviderId, text, 'transform', { instruction: transform.prompt, context });
    return { text: result.text, transform: { id: transform.id, name: transform.name } };
  }

  async function transformSelection(id) {
    if (transformBusy) return { inserted: false };
    transformBusy = true;
    const restMode = settingsCache && settingsCache.showFloatingBarAtRest ? 'resting' : 'hidden';
    try {
      const selection = await captureSelection();
      if (!selection || !selection.text || !selection.text.trim()) {
        notify({ title: 'Select some text first', body: 'Highlight text in any app, then press Alt+Shift+T to transform it.' });
        return { inserted: false };
      }
      try { indicator.setMode('processing'); } catch { /* indicator optional */ }
      const result = await runTransform(id, selection.text, selection.context);
      const placed = writing ? await writing.deliver(result.text, selection.target ?? null) : await textInserter.insert(result.text);
      pipeline.rememberText(result.text);
      pipeline.setUnpolished?.({ polished: result.text, original: selection.text });
      try {
        await getHistory()?.append({ text: result.text, originalText: selection.text, purpose: 'transform', model: result.transform.id, appName: selection.context?.appName, wordCount: result.text.split(/\s+/).filter(Boolean).length });
      } catch { /* history is best effort */ }
      sendToRenderer('flow:event', { type: 'history-changed' });
      diagnostic('transform.applied', 'info', { transform: result.transform.id });
      return { ...placed, text: result.text };
    } catch (error) {
      notify({ title: 'Transform failed', body: String(error?.message || error).slice(0, 180) });
      diagnostic('transform.failed', 'warn', { code: String(error?.message || 'error').slice(0, 120) });
      return { inserted: false, error: String(error?.message || error) };
    } finally {
      try { if (indicator.getMode() === 'processing') indicator.setMode(restMode); } catch { /* ignore */ }
      transformBusy = false;
    }
  }

  // ---- Floating-bar language switch (Tier 1) --------------------------------
  function languageCycle(prefs) {
    const preferred = Array.isArray(prefs.preferredLanguages) ? prefs.preferredLanguages.filter(code => code && code !== 'auto') : [];
    return ['auto', ...(preferred.length ? preferred : ['en'])];
  }

  async function cycleLanguage() {
    const prefs = await getSettings();
    const cycle = languageCycle(prefs);
    const index = cycle.indexOf(prefs.language);
    const nextLanguage = cycle[(index + 1) % cycle.length];
    const next = await updateSettings({ language: nextLanguage });
    settingsCache = next;
    indicator.setLanguage(languageLabel(nextLanguage));
    sendToRenderer('flow:event', { type: 'settings', settings: next });
    return nextLanguage;
  }

  async function setLanguage(code) {
    const prefs = await getSettings();
    if (typeof code !== 'string' || !languageCycle(prefs).includes(code)) return prefs.language;
    const next = await updateSettings({ language: code });
    settingsCache = next;
    indicator.setLanguage(languageLabel(code));
    sendToRenderer('flow:event', { type: 'settings', settings: next });
    return code;
  }

  // ---- Shortcuts ---------------------------------------------------------------
  function setShortcut(name, accelerator, enabled, handler) {
    const current = registered.get(name);
    if (current && (!enabled || current !== accelerator)) {
      try { globalShortcut.unregister(current); } catch { /* ignore */ }
      registered.delete(name);
    }
    if (enabled && !registered.has(name)) {
      try {
        if (globalShortcut.register(accelerator, handler)) registered.set(name, accelerator);
        else diagnostic('shortcut.registration-failed', 'warn', { shortcut: accelerator });
      } catch { diagnostic('shortcut.registration-failed', 'warn', { shortcut: accelerator }); }
    }
  }

  function configure(prefs) {
    if (!prefs) return;
    settingsCache = prefs;
    setShortcut('undo-ai', UNDO_AI_ACCELERATOR, prefs.undoAIShortcutEnabled !== false, () => { void undoAIEdit().catch(() => notify({ title: 'Undo AI edit failed', body: 'The original text could not be inserted.' })); });
    setShortcut('transform', TRANSFORM_ACCELERATOR, prefs.transformShortcutEnabled !== false, () => { void transformSelection(); });
    setShortcut('scratchpad', SCRATCHPAD_ACCELERATOR, prefs.scratchpadShortcutEnabled !== false, () => showScratchpad());
    try { indicator.setLanguage(languageLabel(prefs.language)); } catch { /* ignore */ }
  }

  function registerIpc(ipcMain, isTrustedSender) {
    const guard = (event) => { if (!isTrustedSender(event.sender)) throw new Error('Request is not from the application window'); };
    ipcMain.handle('scratchpad:list', async event => { guard(event); return scratchpad().list(); });
    ipcMain.handle('scratchpad:save', async (event, note) => { guard(event); return scratchpad().save(note); });
    ipcMain.handle('scratchpad:delete', async (event, id) => { guard(event); return scratchpad().remove(id); });
    ipcMain.handle('transforms:list', async event => { guard(event); return listTransforms((await getSettings()).transforms); });
    ipcMain.handle('transforms:run', async (event, args) => {
      guard(event);
      if (!args || typeof args.text !== 'string' || !args.text.trim() || args.text.length > 100000 || (args.id !== undefined && (typeof args.id !== 'string' || args.id.length > 48))) throw new Error('Invalid transform request');
      return runTransform(args.id, args.text, null);
    });
    ipcMain.handle('learned:undo', async (event, args) => {
      guard(event);
      if (!args || typeof args.from !== 'string' || typeof args.to !== 'string' || args.from.length > 80 || args.to.length > 80) throw new Error('Invalid learned word');
      return undoLearned(args.from, args.to);
    });
    ipcMain.handle('ai:undo-last', async event => { guard(event); return undoAIEdit(); });
  }

  function dispose() {
    for (const timer of learnTimers) clearTimeoutFn(timer);
    learnTimers.clear();
    setEscape(false);
    for (const accelerator of registered.values()) { try { globalShortcut.unregister(accelerator); } catch { /* ignore */ } }
    registered.clear();
  }

  return Object.freeze({ captureContext, takeScreenContext, onIndicatorState, afterInsert, watchCorrections, applyLearned, undoLearned, undoAIEdit, runTransform, transformSelection, cycleLanguage, setLanguage, languageChoices: prefs => languageCycle(prefs || {}), configure, registerIpc, dispose });
}

module.exports = { createFlowFeatures, languageLabel, UNDO_AI_ACCELERATOR, TRANSFORM_ACCELERATOR, SCRATCHPAD_ACCELERATOR };
