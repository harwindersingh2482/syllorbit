// Backup, restore and import of user data. Everything happens on this
// computer; nothing is uploaded.
//
// Safety rules enforced here:
//  - credentials (API keys) are never exported or imported;
//  - commands (custom voice actions) and integrations are never imported;
//  - imported preferences can never switch on cloud processing, AI context
//    sharing or start-at-login;
//  - every import is previewed first, merged without replacing existing
//    entries, snapshotted beforehand and rolled back if any step fails;
//  - source files and folders are only read, never changed.
const path = require('node:path');
const zlib = require('node:zlib');
const { randomUUID } = require('node:crypto');
const { BRAND } = require('./brand.cjs');
const { cleanImportedNote, decodeNotesFile, encodeNotesFile } = require('./meeting-notes-store.cjs');

const BACKUP_FORMAT = 'syllorbit-backup';
const BACKUP_VERSION = 1;
const MAX_BACKUP_FILE_BYTES = 256 * 1024 * 1024;
const MAX_BACKUP_BYTES = 480 * 1024 * 1024;
const MAX_TEXT_IMPORT_BYTES = 3 * 1024 * 1024;
const LIMITS = Object.freeze({ vocabulary: 200, replacements: 200, snippets: 100, history: Infinity, meetingNotes: Infinity, scratchpad: 50 });

// Preferences that are safe to carry between installs. Deliberately absent:
// provider ids, transcriptionEngine, contextToAI, launchAtLogin, microphoneId
// and anything else that sends data elsewhere or is specific to one computer.
const PREFERENCE_KEYS = Object.freeze(['language', 'preferredLanguages', 'formatting', 'theme', 'removeFillers', 'voiceCommands', 'spokenEmojisEnabled',
  'autoCorrectTerms', 'autoLists', 'pauseLayout', 'pauseSeconds', 'pauseMode', 'shortcut', 'shortcutMode', 'dictationShortcutKey',
  'closeToTray', 'showFloatingBarAtRest', 'localModel', 'saveRecordings', 'saveHistory', 'retentionDays']);
const STYLE_KEYS = Object.freeze(['personalInstructions', 'appStyles', 'styleSamples', 'transforms', 'defaultTransformId']);

const CATEGORY_LABELS = Object.freeze({
  dictionary: 'Dictionary words', replacements: 'Word replacements', snippets: 'Snippets', style: 'Writing style and transforms',
  preferences: 'Preferences', history: 'Dictation history', meetingNotes: 'Meeting notes', scratchpad: 'Scratchpad notes',
});

const IMPORT_SOURCES = Object.freeze([
  { id: 'syllorbit-backup', supported: true, label: 'Restore a Syllorbit backup', detail: `A .${BRAND.backupExtension} file created in Settings › Data Management.` },
  { id: 'harvionyx-flow', supported: true, label: 'Import from an earlier Harvionyx Flow installation', detail: 'Reads the data folder of an earlier installation. API keys are not copied.' },
  { id: 'files', supported: true, label: 'Import supported files from another application', detail: 'Word lists (.csv, .txt) and snippets (.json).' },
  { id: 'wispr-flow', supported: false, label: 'Import from Wispr Flow', detail: 'Not supported. Wispr Flow does not publish the format of its data export, so Syllorbit cannot read it reliably. You can still bring word lists and snippets across as .csv or .json files.' },
]);

const previews = new Map(); // token -> { userDataDir, payload, expires }

const text = (value, max) => typeof value === 'string' && value.trim() && value.length <= max ? value.trim() : '';
const lower = value => String(value).trim().toLocaleLowerCase();
const safeId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : randomUUID();
const list = value => Array.isArray(value) ? value : [];

// Reduces anything read from a file to plain, bounded data. Unknown
// categories (custom actions, providers, ...) are dropped here.
function sanitisePayload(data) {
  const input = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  let skipped = 0;
  const keep = (items, map) => { const out = []; for (const item of list(items)) { const value = map(item); if (value) out.push(value); else skipped += 1; } return out; };
  const dictionarySource = input.dictionary && typeof input.dictionary === 'object' ? input.dictionary : {};
  const vocabulary = keep(Array.isArray(input.dictionary) ? input.dictionary : dictionarySource.vocabulary, item => text(item, 80));
  const pronunciations = keep(dictionarySource.pronunciations, item => {
    const term = item && text(item.term, 80), heard = item ? list(item.heard).map(value => text(value, 80)).filter(Boolean).slice(0, 12) : [];
    return term && heard.length ? { term, heard } : null;
  });
  const replacements = keep(input.replacements, item => {
    const from = item && text(item.from, 80);
    return from && typeof item.to === 'string' && item.to.length <= 200 ? { from, to: item.to } : null;
  });
  const snippets = keep(input.snippets, item => {
    const trigger = item && text(item.trigger, 80);
    return trigger && typeof item.expansion === 'string' && item.expansion.trim() && item.expansion.length <= 4000 ? { trigger, expansion: item.expansion } : null;
  });
  const pick = (source, keys) => Object.fromEntries(keys.filter(key => source && typeof source === 'object' && source[key] !== undefined).map(key => [key, source[key]]));
  const history = keep(input.history, row => {
    if (!row || typeof row.text !== 'string' || !row.text.trim() || row.text.length > 100000) return null;
    const out = { id: safeId(row.id), createdAt: typeof row.createdAt === 'string' && !Number.isNaN(Date.parse(row.createdAt)) ? new Date(row.createdAt).toISOString() : new Date(0).toISOString(),
      text: row.text.trim(), recordingName: '', model: text(row.model, 32), language: text(row.language, 32) };
    if (Number.isFinite(row.durationSeconds) && row.durationSeconds >= 0) out.durationSeconds = Math.min(86400, Math.round(row.durationSeconds));
    if (Number.isInteger(row.wordCount) && row.wordCount >= 0) out.wordCount = row.wordCount;
    if (typeof row.appName === 'string' && row.appName) out.appName = row.appName.slice(0, 80);
    if (['dictation', 'command', 'transform'].includes(row.purpose)) out.purpose = row.purpose;
    return out;
  });
  const meetingNotes = keep(input.meetingNotes, note => cleanImportedNote(note));
  const scratchpad = keep(input.scratchpad, note => note && typeof note.text === 'string' && note.text.length <= 200000
    ? { id: safeId(note.id), text: note.text, title: typeof note.title === 'string' ? note.title.slice(0, 200) : undefined,
        createdAt: typeof note.createdAt === 'string' ? note.createdAt.slice(0, 40) : undefined, updatedAt: typeof note.updatedAt === 'string' ? note.updatedAt.slice(0, 40) : new Date(0).toISOString() } : null);
  return { payload: { dictionary: { vocabulary, pronunciations }, replacements, snippets, style: pick(input.style, STYLE_KEYS), preferences: pick(input.preferences, PREFERENCE_KEYS), history, meetingNotes, scratchpad }, skipped };
}

function decodeBackup(buffer, { maxBytes = MAX_BACKUP_BYTES } = {}) {
  let parsed;
  try { parsed = JSON.parse(zlib.gunzipSync(buffer, { maxOutputLength: maxBytes }).toString('utf8')); }
  catch (error) {
    if (error && (error.code === 'ERR_BUFFER_TOO_LARGE' || /maxOutputLength|larger than/i.test(String(error.message)))) throw new Error('This backup is too large to open safely.');
    throw new Error('This file is not a valid Syllorbit backup.');
  }
  if (!parsed || typeof parsed !== 'object' || parsed.format !== BACKUP_FORMAT || !parsed.data || typeof parsed.data !== 'object') throw new Error('This file is not a valid Syllorbit backup.');
  if (!Number.isInteger(parsed.formatVersion) || parsed.formatVersion > BACKUP_VERSION) throw new Error('This backup was made by a newer version of Syllorbit. Update Syllorbit, then try again.');
  return parsed;
}

// RFC 4180-style CSV: quoted fields, doubled quotes, CRLF or LF.
function parseCsv(source) {
  const rows = []; let row = [], field = '', quoted = false;
  const input = source.replace(/^﻿/, '');
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];
    if (quoted) { if (char === '"') { if (input[i + 1] === '"') { field += '"'; i += 1; } else quoted = false; } else field += char; continue; }
    if (char === '"') quoted = true;
    else if (char === ',') { row.push(field); field = ''; }
    else if (char === '\n' || char === '\r') { if (char === '\r' && input[i + 1] === '\n') i += 1; row.push(field); rows.push(row); row = []; field = ''; }
    else field += char;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function parseTextFile(name, buffer) {
  const extension = path.extname(name).toLowerCase();
  const source = buffer.toString('utf8');
  let skipped = 0;
  if (extension === '.txt') return { source: 'Text word list', data: { dictionary: { vocabulary: source.replace(/^﻿/, '').split(/\r?\n/).map(line => line.trim()).filter(Boolean) } }, skipped };
  if (extension === '.csv') {
    const vocabulary = [], replacements = [];
    for (const row of parseCsv(source)) {
      const cells = row.map(cell => cell.trim()).filter(Boolean);
      if (!cells.length) continue;
      if (cells.length === 1) vocabulary.push(cells[0]);
      else if (cells.length === 2) replacements.push({ from: cells[0], to: cells[1] });
      else skipped += 1; // more than two columns is not a word or a correction
    }
    return { source: 'CSV word list', data: { dictionary: { vocabulary }, replacements }, skipped };
  }
  let parsed;
  try { parsed = JSON.parse(source.replace(/^﻿/, '')); } catch { throw new Error('This JSON file could not be read. Check that it is valid JSON.'); }
  const data = { dictionary: { vocabulary: [] }, replacements: [], snippets: [] };
  const items = Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' ? [...list(parsed.vocabulary), ...list(parsed.dictionary), ...list(parsed.snippets), ...list(parsed.replacements)] : [];
  for (const item of items) {
    if (typeof item === 'string') data.dictionary.vocabulary.push(item);
    else if (item && typeof item === 'object' && typeof (item.trigger ?? item.name) === 'string' && typeof (item.expansion ?? item.text) === 'string') data.snippets.push({ trigger: item.trigger ?? item.name, expansion: item.expansion ?? item.text });
    else if (item && typeof item === 'object' && typeof (item.from ?? item.misspelling) === 'string' && typeof (item.to ?? item.correction) === 'string') data.replacements.push({ from: item.from ?? item.misspelling, to: item.to ?? item.correction });
    else skipped += 1;
  }
  return { source: 'JSON file', data, skipped };
}

function createDataTransfer({ userDataDir, settings, io, appVersion = '', now = () => new Date() }) {
  const files = { history: path.join(userDataDir, 'history.json'), meetingNotes: path.join(userDataDir, 'meeting-notes.json'), scratchpad: path.join(userDataDir, 'scratchpad.json'), settings: path.join(userDataDir, 'settings.json') };
  const snapshotDir = path.join(userDataDir, 'import-snapshot');

  async function readRows(file) {
    let rows;
    try { rows = JSON.parse(await io.readFile(file, 'utf8')); }
    catch (error) { if (error && error.code === 'ENOENT') return []; throw new Error(`${path.basename(file)} could not be read, so nothing was changed.`); }
    if (!Array.isArray(rows)) throw new Error(`${path.basename(file)} is in a format this version cannot read, so nothing was changed.`);
    return rows;
  }
  // Meeting notes have a versioned file. Rows this version cannot read are
  // kept with it, never lost by an import.
  async function readNotes() {
    let raw;
    try { raw = await io.readFile(files.meetingNotes, 'utf8'); }
    catch (error) { if (error && error.code === 'ENOENT') return { notes: [], unreadable: [] }; throw error; }
    return decodeNotesFile(raw);
  }
  async function writeNotes(state) {
    const temp = `${files.meetingNotes}.${process.pid}.tmp`;
    await io.writeFile(temp, encodeNotesFile(state), { encoding: 'utf8', flush: true });
    await io.rename(temp, files.meetingNotes);
  }
  async function writeRows(file, rows) {
    const temp = `${file}.${process.pid}.tmp`;
    await io.writeFile(temp, JSON.stringify(rows), { encoding: 'utf8', flush: true });
    await io.rename(temp, file);
  }
  const exists = async file => { try { await io.stat(file); return true; } catch { return false; } };

  async function currentState() {
    const notes = await readNotes();
    return { settings: await settings.get(), history: await readRows(files.history), meetingNotes: notes.notes, unreadableNotes: notes.unreadable, scratchpad: await readRows(files.scratchpad) };
  }

  // Works out what an import would add, without changing anything.
  function plan(payload, state) {
    const s = state.settings;
    const mergeBy = (existing, incoming, key, limit) => {
      const seen = new Set(existing.map(key)); const added = [];
      for (const item of incoming) { const k = key(item); if (seen.has(k)) continue; seen.add(k); added.push(item); }
      const room = Math.max(0, limit - existing.length);
      return { added: added.slice(0, room), duplicates: incoming.length - added.length, overLimit: Math.max(0, added.length - room) };
    };
    const historyKey = row => `${row.createdAt}\n${row.text}`;
    const existingHistoryIds = new Set(state.history.map(row => row.id)), existingHistoryKeys = new Set(state.history.map(historyKey));
    const newHistory = payload.history.filter(row => !existingHistoryIds.has(row.id) && !existingHistoryKeys.has(historyKey(row)));
    const style = Object.fromEntries(Object.entries(payload.style).filter(([key, value]) => JSON.stringify(s[key]) !== JSON.stringify(value)));
    const preferences = Object.fromEntries(Object.entries(payload.preferences).filter(([key, value]) => JSON.stringify(s[key]) !== JSON.stringify(value)));
    return {
      dictionary: { ...mergeBy(s.vocabulary, payload.dictionary.vocabulary, lower, LIMITS.vocabulary), total: payload.dictionary.vocabulary.length,
        pronunciations: mergeBy(s.pronunciations || [], payload.dictionary.pronunciations, item => lower(item.term), 300).added },
      replacements: { ...mergeBy(s.replacements, payload.replacements, item => lower(item.from), LIMITS.replacements), total: payload.replacements.length },
      snippets: { ...mergeBy(s.snippets, payload.snippets, item => lower(item.trigger), LIMITS.snippets), total: payload.snippets.length },
      style: { added: Object.keys(style), patch: style, total: Object.keys(payload.style).length, duplicates: Object.keys(payload.style).length - Object.keys(style).length, overLimit: 0 },
      preferences: { added: Object.keys(preferences), patch: preferences, total: Object.keys(payload.preferences).length, duplicates: Object.keys(payload.preferences).length - Object.keys(preferences).length, overLimit: 0 },
      history: { added: newHistory, total: payload.history.length, duplicates: payload.history.length - newHistory.length, overLimit: 0 },
      meetingNotes: { ...mergeBy(state.meetingNotes, payload.meetingNotes, note => note.id, LIMITS.meetingNotes), total: payload.meetingNotes.length },
      scratchpad: { ...mergeBy(state.scratchpad, payload.scratchpad, note => note.id, LIMITS.scratchpad), total: payload.scratchpad.length },
    };
  }

  async function load(request) {
    if (!request || typeof request.path !== 'string' || !path.isAbsolute(request.path)) throw new Error('Choose a file or folder to import.');
    if (request.kind === 'folder') {
      const read = async name => { try { return JSON.parse(await io.readFile(path.join(request.path, name), 'utf8')); } catch { return null; } };
      const saved = await read('settings.json'), history = await read('history.json'), noteFile = await read('meeting-notes.json'), pad = await read('scratchpad.json');
      const notes = noteFile ? decodeNotesFile(JSON.stringify(noteFile)).notes : null;
      if (path.resolve(request.path) === path.resolve(userDataDir) || (!saved && !history && !notes && !pad)) throw new Error('No Harvionyx Flow data was found in that folder.');
      const from = saved && typeof saved === 'object' ? saved : {};
      return { source: 'Harvionyx Flow data folder', data: { dictionary: { vocabulary: from.vocabulary, pronunciations: from.pronunciations }, replacements: from.replacements, snippets: from.snippets,
        style: from, preferences: from, history, meetingNotes: notes, scratchpad: pad }, skipped: 0 };
    }
    const extension = path.extname(request.path).toLowerCase();
    const info = await io.stat(request.path);
    if (!info.isFile()) throw new Error('Choose a file to import.');
    if (extension === `.${BRAND.backupExtension}`) {
      if (info.size > MAX_BACKUP_FILE_BYTES) throw new Error('This backup is too large to open safely.');
      return { source: 'Syllorbit backup', data: decodeBackup(await io.readFile(request.path)).data, skipped: 0 };
    }
    if (!['.csv', '.txt', '.json'].includes(extension)) throw new Error('This file type is not supported. Syllorbit can import .syllorbit-backup, .csv, .txt and .json files.');
    if (info.size > MAX_TEXT_IMPORT_BYTES) throw new Error('This file is too large to import (the limit is 3 MB).');
    return parseTextFile(request.path, await io.readFile(request.path));
  }

  async function snapshot() {
    await io.rm(snapshotDir, { recursive: true, force: true });
    await io.mkdir(snapshotDir, { recursive: true });
    const manifest = {};
    for (const [key, file] of Object.entries(files)) {
      manifest[key] = await exists(file);
      if (manifest[key]) await io.copyFile(file, path.join(snapshotDir, path.basename(file)));
    }
    await io.writeFile(path.join(snapshotDir, 'manifest.json'), JSON.stringify({ createdAt: now().toISOString(), files: manifest }), { encoding: 'utf8' });
  }
  async function restoreSnapshot() {
    let manifest;
    try { manifest = JSON.parse(await io.readFile(path.join(snapshotDir, 'manifest.json'), 'utf8')); } catch { return false; }
    for (const [key, file] of Object.entries(files)) {
      if (manifest.files && manifest.files[key]) await io.copyFile(path.join(snapshotDir, path.basename(file)), file);
      else await io.rm(file, { force: true });
    }
    await io.rm(snapshotDir, { recursive: true, force: true });
    return true;
  }

  return Object.freeze({
    sources: () => IMPORT_SOURCES,

    async exportBackup(outPath) {
      if (typeof outPath !== 'string' || !path.isAbsolute(outPath)) throw new Error('Choose where to save the backup.');
      const state = await currentState();
      const s = state.settings;
      const { payload } = sanitisePayload({ dictionary: { vocabulary: s.vocabulary, pronunciations: s.pronunciations }, replacements: s.replacements, snippets: s.snippets,
        style: s, preferences: s, history: state.history, meetingNotes: state.meetingNotes, scratchpad: state.scratchpad });
      // History keeps the name of its recording inside a backup only as text; audio itself is not included.
      const backup = { format: BACKUP_FORMAT, formatVersion: BACKUP_VERSION, app: BRAND.productName, appVersion, createdAt: now().toISOString(),
        includesCredentials: false, includesAudio: false, data: payload };
      if (payload.meetingNotes.length !== state.meetingNotes.length || payload.history.length !== state.history.filter(row => row && typeof row.text === 'string' && row.text.trim()).length) throw new Error('Some entries could not be included, so no backup was written.');
      const plain = Buffer.from(JSON.stringify(backup), 'utf8');
      if (plain.length > MAX_BACKUP_BYTES) throw new Error('There is too much data for one backup file. Export or delete some long meeting notes first.');
      const packed = zlib.gzipSync(plain);
      if (packed.length > MAX_BACKUP_FILE_BYTES) throw new Error('There is too much data for one backup file. Export or delete some long meeting notes first.');
      const temp = `${outPath}.${process.pid}.tmp`;
      await io.writeFile(temp, packed, { flush: true });
      // A backup only counts once it has been read back and opened.
      const check = decodeBackup(await io.readFile(temp)).data;
      if (check.meetingNotes.length !== payload.meetingNotes.length || check.history.length !== payload.history.length) { await io.rm(temp, { force: true }); throw new Error('The backup could not be verified, so it was not saved.'); }
      await io.rename(temp, outPath);
      const counts = { dictionary: payload.dictionary.vocabulary.length, replacements: payload.replacements.length, snippets: payload.snippets.length,
        history: payload.history.length, meetingNotes: payload.meetingNotes.length, scratchpad: payload.scratchpad.length };
      return { path: outPath, bytes: (await io.stat(outPath)).size, counts };
    },

    async preview(request) {
      const loaded = await load(request);
      const { payload, skipped } = sanitisePayload(loaded.data);
      const planned = plan(payload, await currentState());
      const categories = Object.keys(CATEGORY_LABELS).filter(id => planned[id].total > 0).map(id => ({ id, label: CATEGORY_LABELS[id], total: planned[id].total,
        added: planned[id].added.length, duplicates: planned[id].duplicates, overLimit: planned[id].overLimit }));
      if (!categories.length) throw new Error('There is nothing to import in that file.');
      for (const [token, entry] of previews) if (entry.expires < Date.now() || previews.size > 8) previews.delete(token);
      const token = randomUUID();
      previews.set(token, { userDataDir, payload, expires: Date.now() + 30 * 60 * 1000 });
      return { token, source: loaded.source, categories, skipped: skipped + loaded.skipped,
        notes: ['API keys are never imported.', 'Audio recordings are not part of an import.', 'Existing entries are kept; only new ones are added.'] };
    },

    async apply(token, selected) {
      const entry = previews.get(token);
      if (!entry || entry.userDataDir !== userDataDir || entry.expires < Date.now()) throw new Error('This import has expired. Choose the file again.');
      if (!Array.isArray(selected) || !selected.length || selected.some(id => !Object.hasOwn(CATEGORY_LABELS, id))) throw new Error('Choose at least one kind of data to import.');
      const chosen = new Set(selected);
      const state = await currentState();
      const planned = plan(entry.payload, state);
      const added = {};
      await snapshot();
      try {
        const patch = {};
        if (chosen.has('dictionary')) {
          patch.vocabulary = [...state.settings.vocabulary, ...planned.dictionary.added];
          if (planned.dictionary.pronunciations.length) patch.pronunciations = [...(state.settings.pronunciations || []), ...planned.dictionary.pronunciations];
          added.dictionary = planned.dictionary.added.length;
        }
        if (chosen.has('replacements')) { patch.replacements = [...state.settings.replacements, ...planned.replacements.added]; added.replacements = planned.replacements.added.length; }
        if (chosen.has('snippets')) { patch.snippets = [...state.settings.snippets, ...planned.snippets.added]; added.snippets = planned.snippets.added.length; }
        if (Object.keys(patch).length) await settings.update(patch);
        // Scalar settings are applied one at a time so one unsupported value cannot block the rest.
        for (const id of ['style', 'preferences']) {
          if (!chosen.has(id)) continue;
          added[id] = 0;
          const values = { ...planned[id].patch };
          if ('shortcut' in values || 'shortcutMode' in values) { // these two are only valid together
            const pair = { shortcut: values.shortcut ?? state.settings.shortcut, shortcutMode: values.shortcutMode ?? state.settings.shortcutMode };
            delete values.shortcut; delete values.shortcutMode;
            try { await settings.update(pair); added[id] += 1; } catch { /* keep the current shortcut */ }
          }
          for (const [key, value] of Object.entries(values)) { try { await settings.update({ [key]: value }); added[id] += 1; } catch { /* skipped */ } }
        }
        if (chosen.has('history') && planned.history.added.length) {
          const rows = [...state.history, ...planned.history.added].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
          await writeRows(files.history, rows);
        }
        if (chosen.has('history')) added.history = planned.history.added.length;
        if (chosen.has('meetingNotes')) { if (planned.meetingNotes.added.length) await writeNotes({ notes: [...state.meetingNotes, ...planned.meetingNotes.added].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))), unreadable: state.unreadableNotes }); added.meetingNotes = planned.meetingNotes.added.length; }
        if (chosen.has('scratchpad')) { if (planned.scratchpad.added.length) await writeRows(files.scratchpad, [...state.scratchpad, ...planned.scratchpad.added]); added.scratchpad = planned.scratchpad.added.length; }
      } catch (error) {
        await restoreSnapshot().catch(() => undefined);
        throw new Error(`The import could not be completed and nothing was changed (${error.message}).`);
      }
      previews.delete(token);
      return { added, canUndo: true };
    },

    undoLastImport: restoreSnapshot,
    async canUndo() { return exists(path.join(snapshotDir, 'manifest.json')); },
  });
}

module.exports = { createDataTransfer, decodeBackup, parseCsv, sanitisePayload, IMPORT_SOURCES, CATEGORY_LABELS, BACKUP_FORMAT, BACKUP_VERSION, MAX_TEXT_IMPORT_BYTES };
