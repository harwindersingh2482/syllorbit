// End-to-end processing for one recording:
//   speech-to-text (local Whisper or the user's cloud provider)
//   -> spoken emoji -> offline cleanup -> snippets/replacements
//   -> optional AI auto-edit in the style chosen for the active app
//   -> history.
// Every optional stage degrades gracefully: when a cloud or AI step fails the
// user still gets the best text produced so far plus a warning.

const path = require('node:path');
const { pauseLayout, renderPoints, formatEnglish } = require('./speech-layout.cjs');
const { editProblem, revertWordSwaps } = require('./edit-guard.cjs');
const { formatDictation, countWords, applySnippets } = require('./dictation-formatter.cjs');
const { formatLists, separateTopics } = require('./list-format.cjs');
const { attachDiscussionTopic } = require('./topic-boundary.cjs');
const { applyKnownTerms } = require('./known-terms.cjs');
const { classifyApplication, normaliseAppStyles, applyLocalStyle } = require('./app-context.cjs');
const { correctVocabulary, prioritiseVocabulary, restoreTermCasing, soundKey } = require('./vocabulary-correction.cjs');
const { extractContextTerms, mergeVocabulary } = require('./context-terms.cjs');
const { isCodeEditor, applyCaseCommands, joinKnownIdentifiers, tidyForCode } = require('./code-dictation.cjs');
const { aliasIndex, nameLikeWords, soundCandidates, acceptRepairs, applyRepairs } = require('./pronunciation.cjs');

// How long to keep waiting for the name check once the editor has answered.
const REPAIR_GRACE_MS = 2500;
const BLOCKS = /\n[ \t]*\n+/;
const blocksOf = text => text.split(BLOCKS).map(part => part.trim()).filter(Boolean);

// Strict pause modes promise one point per pause. An editor may not add line
// or paragraph breaks of its own inside a point.
function keepPointShape(source, edited, listLayout) {
  const breaks = value => (value.match(/\n/g) || []).length;
  if (breaks(edited) <= breaks(source)) return edited;
  return listLayout || !BLOCKS.test(source) ? edited.replace(/\s*\n\s*/g, ' ') : edited.replace(/\n[ \t]*\n+/g, '\n');
}

// Applies dictionary corrections to each timed segment and keeps what was heard
// as `rawText`. A term split across two segments ("Harvey" | "onyx") is written
// into the first one, so no wording is counted twice.
function correctSegments(segments, fix) {
  const corrections = [];
  const out = segments.map(segment => {
    const heard = String(segment?.text || '').trim();
    const fixed = fix(heard);
    corrections.push(...fixed.corrections);
    return fixed.text === heard ? { ...segment, text: heard } : { ...segment, text: fixed.text, rawText: heard };
  });
  for (let index = 0; index + 1 < out.length; index += 1) {
    const first = out[index], second = out[index + 1];
    if (!first.text || !second.text || !/[\p{L}\p{N}]$/u.test(first.text) || second.start - first.end > 1) continue;
    const tail = /(?:[^\s]+\s+)?[^\s]+$/u.exec(first.text)[0], head = /^[^\s]+(?:\s+[^\s]+)?/u.exec(second.text)[0];
    const joined = fix(`${tail} ${head}`);
    const change = joined.corrections[0];
    if (joined.corrections.length !== 1) continue;
    const at = `${tail} ${head}`.indexOf(change.heard);
    if (at < 0 || at >= tail.length || at + change.heard.length <= tail.length + 1) continue;
    out[index] = { ...first, rawText: first.rawText || first.text, text: `${first.text.slice(0, first.text.length - tail.length + at)}${change.term}` };
    out[index + 1] = { ...second, rawText: second.rawText || second.text, text: `${tail} ${head}`.slice(at + change.heard.length).trim() ? `${`${tail} ${head}`.slice(at + change.heard.length).trim()}${second.text.slice(head.length)}`.trim() : second.text.slice(head.length).trim() };
    corrections.push(change);
  }
  return { segments: out.filter(segment => segment.text), corrections };
}

const PURPOSES = new Set(['dictation', 'command', 'meeting']);

const RECOGNISER_HINTS = Object.freeze(['n8n']);

function createDictationPipeline({ settings, localTranscribe, cloud, rewrite, repair = null, pauseProfile = null, rememberHeard = null, saveTrace = null, history, replaceEmoji = text => text, getAppContext = async () => null, takeScreenContext = () => null, now = () => Date.now() }) {
  let localQueue = Promise.resolve();
  const cancelled = new Set();
  let lastFinalText = '';
  // The text before AI editing, so "Undo AI edit" can put it back.
  let lastUnpolished = null;
  let lastHistoryId = '';

  function queueLocal(args) {
    const run = localQueue.then(() => {
      if (cancelled.delete(args.id)) throw new Error('Transcription cancelled');
      return localTranscribe(args);
    });
    localQueue = run.catch(() => undefined);
    return run;
  }

  // `remoteVocabulary` holds only words the user saved themselves. Words read
  // from the screen are in `vocabulary` and are given to the local model alone,
  // including when a failed cloud request falls back to it.
  async function speechToText({ remoteVocabulary, ...args }, preferences, warnings) {
    const wantsCloud = preferences.transcriptionEngine === 'cloud' && typeof preferences.transcriptionProviderId === 'string' && preferences.transcriptionProviderId;
    if (wantsCloud && cloud) {
      try {
        args.onProgress?.('Transcribing with your cloud speech provider…');
        return await cloud.transcribe(preferences.transcriptionProviderId, args.recordingPath, { language: args.language, vocabulary: [...(args.hints || []), ...remoteVocabulary], model: preferences.cloudTranscriptionModel || '', chunks: args.audioChunks || null, pauses: args.pauses || null });
      } catch (error) {
        if (!args.allowLocalFallback) throw error;
        warnings.push(`Cloud transcription failed (${error.message}); used the local model instead.`);
      }
    }
    if (!args.model) throw new Error('Download a local model or choose cloud transcription in Settings');
    const { hints: _hints, audioChunks: _pieces, ...localArgs } = args;
    const result = await queueLocal({ ...localArgs, preferredLanguages: Array.isArray(preferences.preferredLanguages) ? preferences.preferredLanguages : [] });
    return { ...result, engine: 'local' };
  }

  async function processRecording(args) {
    if (!args || typeof args.recordingPath !== 'string' || !args.recordingPath) throw new Error('Invalid transcription request');
    const purpose = PURPOSES.has(args.purpose) ? args.purpose : 'dictation';
    const started = now();
    const preferences = await settings.get();
    const warnings = [];
    // Words on screen in the focused field (read locally at recording start;
    // password fields are never read) help with names and identifiers.
    let screen = null;
    if (purpose === 'dictation' && preferences.contextAwareness !== false) {
      try { screen = takeScreenContext(); } catch { screen = null; }
    }
    const screenTerms = screen && typeof screen.text === 'string' ? extractContextTerms(screen.text) : [];
    // Newest terms first, within the recogniser's hint budget; screen terms
    // only use what the user's own dictionary leaves free.
    const supplied = Array.isArray(args.vocabulary) ? args.vocabulary : [];
    const visible = new Set(screenTerms.map(term => term.toLowerCase()));
    const recent = new Set((preferences.learnedWords || []).map(pair => pair.to.toLowerCase()));
    // Stable sort preserves recency inside each group. The budget is consumed from the end.
    const rank = seen => term => typeof term === 'string'
      ? 2 * Number(seen.has(term.toLowerCase())) + Number(recent.has(term.toLowerCase())) : 0;
    const ordered = seen => { const priority = rank(seen); return prioritiseVocabulary([...supplied].sort((a, b) => priority(a) - priority(b))); };
    const userVocabulary = ordered(visible);
    // What may leave this PC is chosen without looking at the screen at all.
    const remoteVocabulary = ordered(new Set());
    const vocabulary = screenTerms.length ? prioritiseVocabulary([...screenTerms.slice().reverse(), ...userVocabulary.slice().reverse()], 800) : userVocabulary;
    // Names the recogniser cannot spell from sound alone ("n8n" came out as
    // NN, Anatan, N10, NetEnt); seeing them in its glossary is enough.
    const have = new Set(remoteVocabulary.map(term => String(term).toLowerCase()));
    const hints = preferences.knownTerms !== false && purpose !== 'meeting' ? RECOGNISER_HINTS.filter(term => !have.has(term.toLowerCase())) : [];
    const stt = await speechToText({ ...args, vocabulary, remoteVocabulary, hints, allowLocalFallback: Boolean(args.model) }, preferences, warnings);
    const sttMs = now() - started;
    const rawText = typeof stt.text === 'string' ? stt.text.trim() : '';
    const segments = Array.isArray(stt.segments) ? stt.segments : [];

    // Fix near-misses of dictionary terms ("Harvey onyx" -> "Harvionyx").
    const correctionTerms = mergeVocabulary(preferences.vocabulary, screenTerms);
    // Text bound for an AI provider is corrected with the user's own words only,
    // unless they chose to share the field with it. Spellings taken from the
    // screen are applied afterwards, on this PC.
    const screenShared = preferences.contextToAI === true;
    const sharedTerms = screenShared ? correctionTerms : mergeVocabulary(preferences.vocabulary, []);
    // Forms each term was heard as before: taught by voice or learned from a fix.
    const aliases = aliasIndex(preferences.pronunciations, preferences.learnedWords);
    const fixTerms = (value, terms = sharedTerms) => (preferences.autoCorrectTerms === false ? { text: value, corrections: [] } : correctVocabulary(value, terms, { personal: preferences.vocabulary || [], aliases }));
    const fixFromScreen = value => (screenShared || !screenTerms.length ? { text: value, corrections: [] } : fixTerms(value, correctionTerms));
    const tracing = purpose === 'dictation' && preferences.dictationTrace === true && typeof saveTrace === 'function';
    const stages = [];
    const stage = (name, value) => { if (tracing && (!stages.length || stages[stages.length - 1].text !== value)) stages.push({ name, text: value }); };
    const timings = { stt: sttMs };

    if (purpose === 'meeting') {
      // Notes show, search, summarise and export the timed segments, so the
      // corrections are made there and the full text is read back from them.
      const fixed = correctSegments(segments, value => {
        const result = fixTerms(value);
        return preferences.autoCorrectTerms === false ? result : { ...result, text: restoreTermCasing(result.text, preferences.vocabulary) };
      });
      const whole = segments.length ? { text: fixed.segments.map(segment => segment.text).join(' '), corrections: fixed.corrections } : fixTerms(rawText);
      return { text: whole.text, rawText, corrections: whole.corrections, language: stt.language || '', languageProbability: stt.languageProbability ?? 0, segments: fixed.segments, model: stt.model || (stt.engine === 'cloud' ? '' : args.model || ''), engine: stt.engine, polished: false, warnings, durationMs: now() - started };
    }

    const layout = preferences.pauseLayout || 'paragraphs';
    const strictPauses = preferences.pauseMode === 'strict';
    const pauseSeconds = preferences.pauseSeconds ?? 1.1;
    // Personal pause thresholds, learned from this speaker's own pause lengths.
    let personal = {};
    if (purpose === 'dictation' && layout !== 'off' && preferences.pauseAdaptive !== false && pauseProfile) {
      try { personal = await pauseProfile.thresholds(pauseSeconds) || {}; } catch { personal = {}; }
    }
    const layoutStarted = now();
    // Paragraphs follow the pauses measured in the recording itself; provider
    // timestamps only say which word each pause falls after.
    const paused = purpose === 'dictation'
      ? pauseLayout(rawText, { segments, words: stt.words, timeline: args.pauses || null, mode: strictPauses ? 'strict' : 'smart', threshold: pauseSeconds, sentenceThreshold: personal.sentenceThreshold, insideThreshold: personal.insideThreshold, layout })
      : { text: rawText, breaks: 0, heard: 0, source: 'none' };
    timings.layout = now() - layoutStarted;
    if (purpose === 'dictation' && pauseProfile && args.pauses && paused.source && paused.source.startsWith('audio')) void Promise.resolve(pauseProfile.record(paused.decisions)).catch(() => undefined);
    let text = paused.text.trim();
    stage('Speech recognition', rawText);
    stage('Pauses placed', text);
    if (purpose === 'dictation' && !strictPauses && layout === 'paragraphs' && preferences.formatting !== 'raw') {
      // A measured pause aligned to words takes precedence over a text guess.
      text = attachDiscussionTopic(text, paused.source !== 'audio+words' || paused.estimated > 0);
      stage('Discussion topic', text);
    }
    const cleanupStarted = now();
    const speechRepairs = [];
    if (purpose === 'dictation' && preferences.spokenEmojisEnabled) text = replaceEmoji(text);
    if (tracing) stage('Fillers and spoken commands', formatDictation(text, { removeFillers: preferences.removeFillers !== false, voiceCommands: preferences.voiceCommands !== false, backtrack: false, snippets: [], replacements: [] }));
    text = formatDictation(text, {
      removeFillers: preferences.removeFillers !== false,
      voiceCommands: purpose === 'dictation' && preferences.voiceCommands !== false,
      backtrack: purpose === 'dictation' && preferences.backtrack !== false,
      snippets: [], // Snippets applied after AI rewrite to prevent AI from altering expansions
      replacements: preferences.replacements,
      words: Array.isArray(stt.words) ? stt.words : segments.flatMap(segment => segment.words || []),
      onRepairs: list => speechRepairs.push(...list),
    });
    stage('Self-corrections and replacements', text);
    const fixed = fixTerms(text);
    text = fixed.text;
    // Widely used technical terms and names that are not in the dictionary.
    const useKnownTerms = purpose === 'dictation' && preferences.knownTerms !== false && preferences.autoCorrectTerms !== false;
    if (useKnownTerms) {
      const known = applyKnownTerms(text, { vocabulary: preferences.vocabulary });
      text = known.text;
      fixed.corrections.push(...known.corrections);
    }
    stage('Dictionary terms', text);
    timings.cleanup = now() - cleanupStarted;

    let context = null;
    if (purpose === 'dictation') {
      try {
        const app = await getAppContext();
        if (app && (app.process || app.title)) {
          const category = classifyApplication(app.process, app.title);
          const samples = preferences.styleSamples && Array.isArray(preferences.styleSamples[category]) ? preferences.styleSamples[category] : [];
          context = { appName: String(app.process || '').slice(0, 80), category, style: normaliseAppStyles(preferences.appStyles)[category], code: isCodeEditor(app.process, app.title) };
          if (samples.length) context.samples = samples.slice(0, 3);
          if (preferences.contextToAI === true && screen && typeof screen.text === 'string' && screen.text.trim()) context.screenText = screen.text.slice(-1500);
        }
      } catch { context = null; }
    }

    // Developer mode: "camel case user id" -> userId, and spoken words that
    // match an identifier on screen are joined back into it.
    const codeMode = purpose === 'dictation' && preferences.developerMode !== false && context?.code;
    if (purpose === 'dictation' && preferences.developerMode !== false) text = applyCaseCommands(text);
    if (codeMode) text = tidyForCode(joinKnownIdentifiers(text, screenTerms));
    const beforeAI = text;

    let polished = false;
    let rejected = '';
    let reverted = 0;
    let editorFailed = false;
    let editorFailure = '';
    const editStarted = now();
    const autoEdit = purpose === 'dictation' && text && !codeMode && preferences.formatting !== 'raw' && typeof preferences.aiProviderId === 'string' && preferences.aiProviderId && rewrite;
    // What the user gets back when the AI edit is undone or fails.
    const localText = fixFromScreen(beforeAI);
    stage('Before AI editing', beforeAI);
    // Names that may have been misheard are checked against the context by
    // the same AI provider, at the same time as the edit. Its answer is only a
    // proposal: each one must also sound like what was written.
    let repairing = null;
    const repairInfo = { asked: false, proposed: [], accepted: [], ms: 0 };
    if (autoEdit && repair && preferences.termRepair !== false && preferences.autoCorrectTerms !== false && nameLikeWords(beforeAI, preferences.vocabulary).length) {
      const repairStarted = now();
      repairInfo.asked = true;
      repairing = Promise.resolve()
        .then(() => repair(preferences.aiProviderId, beforeAI, { vocabulary: preferences.vocabulary || [], hints: soundCandidates(beforeAI, preferences.vocabulary) }))
        .then(proposals => { repairInfo.ms = now() - repairStarted; return Array.isArray(proposals) ? proposals : []; })
        .catch(() => []);
    }
    if (autoEdit) {
      try {
        args.onProgress?.('Polishing with AI…');
        const result = await rewrite(preferences.aiProviderId, text, preferences.formatting, { context, preserveBlocks: layout !== 'off' });
        if (result && typeof result.text === 'string' && result.text.trim()) {
          let candidate = result.text.trim();
          let pairs = Array.isArray(result.parts) ? result.parts : undefined;
          if (preferences.formatting === 'clean') {
            // Put back any content word the editor swapped for a different one.
            const guard = { allowed: correctionTerms, sameSound: (a, b) => soundKey(a) === soundKey(b) };
            if (pairs) {
              pairs = pairs.map(([a, b]) => { const fixedPart = revertWordSwaps(a, b, guard); reverted += fixedPart.reverted.length; return [a, fixedPart.text]; });
            } else { const fixedText = revertWordSwaps(beforeAI, candidate, guard); reverted += fixedText.reverted.length; candidate = fixedText.text; }
          }
          // One point per pause: the editor may not split or pad a point.
          if (pairs && strictPauses) pairs = pairs.map(([a, b]) => [a, keepPointShape(a, b, layout !== 'paragraphs')]);
          else if (!pairs && strictPauses && layout !== 'off') candidate = keepPointShape(beforeAI, candidate, layout !== 'paragraphs');
          if (pairs) candidate = pairs.map(pair => pair[1]).filter(part => part.trim()).join('\n\n');
          stage('AI editor output', candidate);
          rejected = editProblem(beforeAI, candidate, preferences.formatting === 'clean', pairs);
          if (rejected) warnings.push('Kept local text because AI editing ' + rejected + '.');
          else { text = candidate; polished = true; }
        }
      } catch (error) {
        editorFailed = true;
        editorFailure = error && error.code === 'rate-limit' ? 'rate-limit' : String(error && error.message || 'failed').slice(0, 160);
        warnings.push(error && error.code === 'rate-limit'
          ? `AI polish was skipped: ${error.message}. Corrections, lists and formatting were still done on this PC.`
          : `AI auto-edit was skipped (${error.message}); inserted the cleaned transcript.`);
      }
    }
    if (polished && preferences.autoCorrectTerms !== false) {
      // Restore personal spelling if the editor respelled a name already present.
      const used = (preferences.vocabulary || []).filter(term => beforeAI.includes(term));
      text = correctVocabulary(text, used).text;
    }
    if (purpose === 'dictation' && !codeMode && preferences.formatting === 'clean' && stt.language?.toLowerCase().match(/^(en|english)(-|$)/)) {
      text = formatEnglish(text);
    }
    // The user's own capitalisation for dictionary terms ("n8n", "GitHub").
    if (purpose === 'dictation' && preferences.autoCorrectTerms !== false) text = restoreTermCasing(text, preferences.vocabulary);
    // The editor may have changed the capitals of a known term again.
    if (useKnownTerms && polished) text = applyKnownTerms(text, { vocabulary: preferences.vocabulary, casingOnly: true }).text;
    timings.edit = autoEdit ? now() - editStarted : 0;
    const corrections = fixed.corrections.slice();
    const onScreen = fixFromScreen(text);
    text = onScreen.text;
    corrections.push(...onScreen.corrections);
    if (repairing) {
      const proposals = await Promise.race([repairing, new Promise(resolve => setTimeout(() => resolve(null), REPAIR_GRACE_MS))]);
      if (proposals) {
        repairInfo.proposed = proposals.slice(0, 8);
        const outcome = applyRepairs(text, acceptRepairs(beforeAI, proposals, { vocabulary: preferences.vocabulary || [] }));
        text = outcome.text;
        repairInfo.accepted = outcome.applied;
        corrections.push(...outcome.applied);
      } else repairInfo.timedOut = true;
    }
    stage('Formatting and names', text);
    // Remember how the user's own terms were heard, so the same mishearing is
    // fixed without help next time.
    if (purpose === 'dictation' && typeof rememberHeard === 'function' && corrections.length) {
      const own = new Map((preferences.vocabulary || []).map(term => [String(term).toLocaleLowerCase(), term]));
      const heard = corrections.filter(item => item.kind !== 'contextual-tool' && own.has(item.term.toLocaleLowerCase()) && /\p{Lu}/u.test(item.heard)).map(item => ({ term: own.get(item.term.toLocaleLowerCase()), heard: item.heard }));
      if (heard.length) void Promise.resolve().then(() => rememberHeard(heard)).catch(() => undefined);
    }
    const scored = segments.filter(segment => Number.isFinite(segment.confidence));
    const quality = {
      editor: rejected ? 'rejected' : polished ? 'applied' : editorFailed ? 'failed' : autoEdit ? 'unchanged' : 'off',
      pauseSource: paused.source, pausesHeard: paused.heard, breaks: paused.breaks, reverted, sttMs,
      ...(repairInfo.accepted.length ? { repaired: repairInfo.accepted.length } : {}),
      ...(editorFailure ? { editorReason: editorFailure === 'rate-limit' ? 'rate-limit' : 'error' } : {}),
      ...(autoEdit ? { editMs: now() - editStarted } : {}),
      ...(scored.length ? { confidence: Math.min(...scored.map(segment => segment.confidence)) } : {}),
    };
    if (!polished && context?.style && !codeMode) text = applyLocalStyle(text, context.style);
    // A list the speaker announced or numbered aloud is written as a list.
    // Bullet and numbered pause modes already mark every point.
    let lists = [];
    if (purpose === 'dictation' && !codeMode && preferences.autoLists !== false && preferences.formatting !== 'raw' && layout !== 'bullets' && layout !== 'numbered') {
      const listed = formatLists(text);
      text = listed.text; lists = listed.lists;
      if (lists.length) { quality.lists = lists.length; stage('Lists', text); }
    }
    if (purpose === 'dictation' && !codeMode && !strictPauses && layout === 'paragraphs' && preferences.formatting === 'clean') {
      text = separateTopics(text);
      stage('Topic paragraphs', text);
    }
    if (speechRepairs.length) quality.selfRepairs = speechRepairs.length;
    if (purpose === 'dictation' && !codeMode) { quality.points = blocksOf(text).length; text = renderPoints(text, layout); }
    // Apply snippets AFTER AI rewrite so expansions are never rewritten by the AI.
    // Snippets only apply in dictation mode (command mode stays snippet-free).
    if (purpose === 'dictation' && Array.isArray(preferences.snippets) && preferences.snippets.length) {
      text = applySnippets(text, preferences.snippets);
    }

    let historyId = '';
    if (text && history) {
      try {
        const row = await history.append({
          text,
          review: purpose === 'dictation' && preferences.qualityReview ? {
            raw: rawText, cleaned: localText.text, engine: stt.engine, model: stt.model || (stt.engine === 'cloud' ? 'provider default' : args.model),
            editor: rejected ? 'Rejected: ' + rejected : polished ? 'Applied' : autoEdit ? 'Skipped or failed' : 'Off or unavailable',
          } : undefined,
          originalText: polished ? localText.text : undefined,
          quality: purpose === 'dictation' ? quality : undefined,
          processingMs: now() - started,
          recordingName: path.basename(args.recordingPath),
          model: stt.engine === 'cloud' ? 'cloud' : stt.model || args.model,
          language: stt.language,
          durationSeconds: Number.isFinite(args.durationSeconds) ? args.durationSeconds : undefined,
          wordCount: countWords(text),
          appName: context?.appName,
          purpose,
        });
        historyId = row && typeof row.id === 'string' ? row.id : '';
      } catch (error) {
        warnings.push(`Could not save to history (${error.message}).`);
      }
    }
    if (tracing) {
      const timeline = args.pauses || null;
      const trace = {
        version: 1, at: new Date(now()).toISOString(), historyId,
        recording: { name: path.basename(args.recordingPath), seconds: timeline ? timeline.duration : (Number.isFinite(args.durationSeconds) ? args.durationSeconds : null) },
        engine: stt.engine, model: stt.model || args.model || '', language: stt.language || '', app: context?.appName || '',
        settings: { layout, mode: strictPauses ? 'strict' : 'smart', pauseSeconds, adaptive: preferences.pauseAdaptive !== false, formatting: preferences.formatting },
        timeline: timeline ? { duration: timeline.duration, speech: timeline.speech, pauses: timeline.pauses, levels: timeline.levels || null, noiseDb: timeline.noiseDb ?? null, speechDb: timeline.speechDb ?? null } : null,
        provider: {
          words: (Array.isArray(stt.words) ? stt.words : segments.flatMap(segment => segment.words || [])).filter(word => word && Number.isFinite(word.start) && Number.isFinite(word.end)).slice(0, 4000).map(word => ({ w: String(word.word ?? word.text ?? '').trim().slice(0, 60), s: word.start, e: word.end })),
          segments: segments.slice(0, 500).map(segment => ({ s: segment.start, e: segment.end, text: String(segment.text || '').slice(0, 2000), ...(Number.isFinite(segment.confidence) ? { confidence: segment.confidence } : {}) })),
        },
        pause: { source: paused.source, heard: paused.heard, breaks: paused.breaks, estimated: paused.estimated || 0, thresholds: paused.thresholds || null, personal, decisions: paused.decisions || [] },
        stages, corrections, repairs: speechRepairs.slice(0, 40),
        nameCheck: repairInfo,
        editor: { outcome: quality.editor, reason: rejected || editorFailure || '', wordsRestored: reverted },
        lists,
        warnings: warnings.slice(0, 20),
        final: text,
        timings: { ...timings, total: now() - started },
      };
      void Promise.resolve().then(() => saveTrace(trace)).catch(() => undefined);
    }
    if (purpose === 'dictation' && text) {
      lastFinalText = text;
      lastUnpolished = polished ? { polished: text, original: localText.text } : null;
      lastHistoryId = historyId;
    }
    return { text, rawText, originalText: polished ? localText.text : undefined, historyId, screenTerms: screenTerms.length, language: stt.language || '', languageProbability: stt.languageProbability ?? 0, segments, engine: stt.engine, polished, warnings, context, corrections, quality, durationMs: now() - started };
  }

  return Object.freeze({
    process: processRecording,
    cancelQueued(id) {
      if (typeof id !== 'string' || !id) return;
      cancelled.add(id);
      if (cancelled.size > 100) cancelled.delete(cancelled.values().next().value);
    },
    lastText: () => lastFinalText,
    lastUnpolished: () => lastUnpolished,
    lastHistoryId: () => lastHistoryId,
    clearUnpolished() { lastUnpolished = null; },
    setUnpolished(value) { lastUnpolished = value && typeof value.polished === 'string' && typeof value.original === 'string' ? { polished: value.polished, original: value.original } : null; },
    rememberText(text) { if (typeof text === 'string' && text.trim()) lastFinalText = text; },
  });
}

module.exports = { createDictationPipeline };
