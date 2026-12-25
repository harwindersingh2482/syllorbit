const path = require('node:path');
const { randomUUID } = require('node:crypto');
const model = require('./meeting-model.cjs');

const SUMMARY_TYPES = new Set(['concise', 'detailed', 'action-items', 'decisions', 'podcast', 'enhanced']);
const TEMPLATES = new Set(['general', 'one-on-one', 'standup', 'sales', 'interview', 'lecture']);
const STATUSES = new Set(['draft', 'recording', 'processing', 'ready', 'error']);
const FILE_FORMAT = 'syllorbit-meeting-notes';

// Every limit is refused with a message. Nothing already saved is ever
// shortened or dropped to make room.
const LIMITS = Object.freeze({ transcript: 2_000_000, thoughts: 500_000, summary: 100_000, highlights: 2000, actions: 500, claims: 1000, chat: 2000, segments: 20_000, parts: 200, pageSize: 200 });

const isText = (value, max) => typeof value === 'string' && value.length <= max;
const sourceIds = value => (Array.isArray(value) ? value.filter(id => typeof id === 'string' && id.length <= 80).slice(0, 20) : []);

function cleanHighlights(value) {
  if (!Array.isArray(value)) throw new Error('Invalid meeting highlights');
  if (value.length > LIMITS.highlights) throw new Error(`This note already has ${LIMITS.highlights.toLocaleString('en')} highlights, the most it can hold. Remove one to mark another.`);
  return value.map(item => {
    if (!item || !Number.isFinite(item.at) || item.at < 0 || item.at > 86400 || typeof item.label !== 'string' || item.label.length > 200) throw new Error('Invalid meeting highlight');
    return { at: Math.round(item.at), label: item.label.trim() };
  });
}

function cleanActions(value) {
  if (!Array.isArray(value)) throw new Error('Invalid meeting action items');
  if (value.length > LIMITS.actions) throw new Error(`This note already has ${LIMITS.actions} action items, the most it can hold.`);
  return value.map(item => {
    if (!item || typeof item.text !== 'string' || !item.text.trim() || item.text.length > 500) throw new Error('Invalid meeting action item');
    for (const [key, max] of [['owner', 100], ['due', 100], ['condition', 300]]) if (item[key] !== undefined && !isText(item[key], max)) throw new Error('Invalid meeting action item');
    const id = typeof item.id === 'string' && /^[a-z0-9-]{1,40}$/i.test(item.id) ? item.id : randomUUID().slice(0, 12);
    const evidence = sourceIds(item.segmentIds);
    return {
      id, text: item.text.trim(), owner: (item.owner || '').trim(), due: (item.due || '').trim(), done: item.done === true,
      ...(item.condition ? { condition: item.condition.trim() } : {}),
      ...(evidence.length ? { segmentIds: evidence } : {}),
      ...(Number.isInteger(item.sourceRevision) ? { sourceRevision: item.sourceRevision } : {}),
      ...(item.manual === true ? { manual: true } : {}), ...(item.edited === true ? { edited: true } : {}),
    };
  });
}

function cleanClaims(value) {
  if (!Array.isArray(value) || value.length > LIMITS.claims) throw new Error('Invalid meeting claims');
  return value.map(item => {
    if (!item || !model.CLAIM_KINDS.includes(item.kind) || typeof item.text !== 'string' || !item.text.trim() || item.text.length > 1000) throw new Error('Invalid meeting claim');
    for (const key of ['owner', 'due', 'condition']) if (item[key] !== undefined && !isText(item[key], 300)) throw new Error('Invalid meeting claim');
    if (item.status !== undefined && !model.CLAIM_STATUSES.includes(item.status)) throw new Error('Invalid meeting claim');
    return {
      id: typeof item.id === 'string' && /^[a-z0-9-]{1,40}$/i.test(item.id) ? item.id : randomUUID().slice(0, 12),
      kind: item.kind, text: item.text.trim(), status: item.status || 'open', segmentIds: sourceIds(item.segmentIds), sourceRevision: Number.isInteger(item.sourceRevision) ? item.sourceRevision : 0,
      ...(item.owner ? { owner: item.owner.trim() } : {}), ...(item.due ? { due: item.due.trim() } : {}), ...(item.condition ? { condition: item.condition.trim() } : {}),
      ...(typeof item.supersededBy === 'string' ? { supersededBy: item.supersededBy.slice(0, 40) } : {}),
      ...(item.manual === true ? { manual: true } : {}), ...(item.edited === true ? { edited: true } : {}), ...(item.dismissed === true ? { dismissed: true } : {}),
    };
  });
}

function cleanTranslation(value) {
  if (!value || typeof value !== 'object' || !isText(value.language, 60) || !isText(value.text, LIMITS.summary)) throw new Error('Invalid meeting translation');
  return { language: value.language.trim(), text: value.text.trim(), ...(isText(value.ofSummary, 40) && value.ofSummary ? { ofSummary: value.ofSummary } : {}) };
}

function cleanPart(value, sequence) {
  if (!value || typeof value !== 'object') throw new Error('Invalid recording part');
  const start = Number(value.start), end = Number(value.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start || end > 86400) throw new Error('Invalid recording part times');
  if (typeof value.path !== 'string' || value.path.length > 2048 || (value.path && !path.isAbsolute(value.path))) throw new Error('Invalid meeting audio path');
  const status = value.status === undefined ? 'ready' : value.status;
  if (!model.PART_STATUSES.includes(status)) throw new Error('Invalid recording part status');
  return {
    id: typeof value.id === 'string' && /^[a-z0-9-]{1,64}$/i.test(value.id) ? value.id : `p${sequence}-${randomUUID().slice(0, 8)}`,
    sequence, source: ['capture', 'import', 'legacy'].includes(value.source) ? value.source : 'capture',
    start: Math.round(start * 100) / 100, end: Math.round(end * 100) / 100, path: value.path, status,
    bytes: Number.isInteger(value.bytes) && value.bytes >= 0 ? value.bytes : 0, checksum: isText(value.checksum, 128) ? value.checksum : '',
    gaps: (Array.isArray(value.gaps) ? value.gaps : []).filter(gap => gap && Number.isFinite(gap.at) && isText(gap.reason, 100)).slice(0, 500).map(gap => ({ at: gap.at, reason: gap.reason, ...(Number.isFinite(gap.seconds) ? { seconds: gap.seconds } : {}) })),
    ...(value.approximate === true ? { approximate: true } : {}),
    ...(Array.isArray(value.sources) && value.sources.length ? { sources: value.sources.filter(step => Array.isArray(step) && Number.isFinite(step[0]) && ['M', 'C', 'O', '-'].includes(step[1])).slice(0, 20000).map(step => [step[0], step[1]]) } : {}),
    ...(isText(value.name, 200) && value.name ? { name: value.name } : {}),
  };
}

const usable = row => Boolean(row && typeof row === 'object' && typeof row.id === 'string' && typeof row.title === 'string');

// Reads either file shape: the plain list written up to 1.3.0, or the
// versioned file written since 1.4.0.
function decodeNotesFile(raw) {
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw new Error('Meeting notes file is corrupt; it was left unchanged'); }
  const legacy = Array.isArray(parsed);
  if (!legacy && (!parsed || parsed.format !== FILE_FORMAT || !Array.isArray(parsed.notes))) throw new Error('Meeting notes file has an invalid format');
  if (!legacy && parsed.version > model.SCHEMA_VERSION) throw new Error('These meeting notes were saved by a newer version of Syllorbit. Update Syllorbit to open them.');
  const rows = legacy ? parsed : parsed.notes;
  // Rows this version cannot read are carried along untouched, never dropped.
  const unreadable = [...(legacy ? [] : Array.isArray(parsed.unreadable) ? parsed.unreadable : []), ...rows.filter(row => !usable(row))];
  return { legacy, notes: rows.filter(usable).map(model.upgradeNote), unreadable };
}

function encodeNotesFile({ notes, unreadable = [] }, stringify = JSON.stringify) {
  return `{"format":"${FILE_FORMAT}","version":${model.SCHEMA_VERSION},"notes":[${notes.map(stringify).join(',')}]${unreadable.length ? `,"unreadable":${JSON.stringify(unreadable)}` : ''}}`;
}

// The row a list needs. Transcripts stay on disk until a note is opened.
function rowOf(note) {
  const open = (note.actions || []).filter(item => !item.done).length;
  const preview = String(note.summary || note.thoughts || note.transcript || '').replace(/^#+\s*/gm, '').replace(/\s+/g, ' ').trim().slice(0, 160);
  return {
    id: note.id, title: note.title, createdAt: note.createdAt, updatedAt: note.updatedAt, status: note.status, durationSeconds: note.durationSeconds || 0, language: note.language || '', template: note.template || 'general',
    openTasks: open, taskCount: (note.actions || []).length, hasTranscript: Boolean(note.transcript), hasAudio: (note.parts || []).some(part => part.path && ['ready', 'recovered'].includes(part.status)), audioDeleted: note.audioDeleted === true, preview,
  };
}

// Reduces a note from a backup or another profile to valid, bounded data.
// Audio never travels with a note, so its recordings are listed as deleted.
function cleanImportedNote(value) {
  if (!usable(value) || !value.title.trim()) return null;
  const each = (items, clean) => (Array.isArray(items) ? items : []).flatMap(item => { try { return clean([item]); } catch { return []; } });
  const words = (item, max) => (typeof item === 'string' ? item.slice(0, max) : '');
  const date = item => (typeof item === 'string' && !Number.isNaN(Date.parse(item)) ? item : new Date(0).toISOString());
  const count = item => (Number.isInteger(item) && item >= 0 && item < 1e6 ? item : 0);
  const id = /^[A-Za-z0-9_-]{1,64}$/.test(value.id) ? value.id : randomUUID();
  const duration = Number.isFinite(value.durationSeconds) && value.durationSeconds >= 0 ? Math.min(86400, value.durationSeconds) : 0;
  const base = {
    id, title: value.title.trim().slice(0, 200), createdAt: date(value.createdAt), updatedAt: date(value.updatedAt), durationSeconds: duration, recordingPath: '', audioDeleted: true,
    model: words(value.model, 64), language: words(value.language, 32), transcript: words(value.transcript, LIMITS.transcript), thoughts: words(value.thoughts, LIMITS.thoughts), summary: words(value.summary, LIMITS.summary),
    status: value.transcript ? 'ready' : 'draft', summaryType: SUMMARY_TYPES.has(value.summaryType) ? value.summaryType : 'concise', template: TEMPLATES.has(value.template) ? value.template : 'general',
    chat: (Array.isArray(value.chat) ? value.chat : []).filter(item => item && isText(item.question, 2000) && isText(item.answer, LIMITS.summary)).slice(0, LIMITS.chat).map(item => ({ question: item.question, answer: item.answer, createdAt: date(item.createdAt), ...(Number.isInteger(item.revision) ? { revision: item.revision } : {}), ...(sourceIds(item.segmentIds).length ? { segmentIds: sourceIds(item.segmentIds) } : {}) })),
    highlights: each(value.highlights, cleanHighlights).slice(0, LIMITS.highlights), actions: each(value.actions, cleanActions).slice(0, LIMITS.actions), followUp: words(value.followUp, LIMITS.summary),
    translation: value.translation ? each([value.translation], ([item]) => [cleanTranslation(item)])[0] || null : null,
  };
  const segments = value.schema === model.SCHEMA_VERSION ? (Array.isArray(value.segments) ? value.segments : []).filter(line => line && isText(line.id, 80) && line.id && isText(line.text, 20000) && line.text.trim() && Number.isFinite(line.start) && line.start >= 0 && line.start <= 86400).slice(0, LIMITS.segments).map(line => ({
    id: line.id, partId: words(line.partId, 64), start: line.start, end: Number.isFinite(line.end) ? Math.max(line.start, line.end) : line.start, text: line.text, ...(isText(line.speaker, 60) && line.speaker ? { speaker: line.speaker } : {}),
    ...(isText(line.rawText, 20000) && line.rawText ? { rawText: line.rawText } : {}), ...(line.edited === true ? { edited: true } : {}), ...(line.untimed === true ? { untimed: true } : {}),
  })) : [];
  if (!segments.length) return model.upgradeNote(base);
  const parts = (Array.isArray(value.parts) ? value.parts : []).slice(0, LIMITS.parts).flatMap((part, index) => { try { return [cleanPart({ ...part, path: '', status: 'deleted' }, index + 1)]; } catch { return []; } });
  const speakers = Object.fromEntries(Object.entries(value.speakers && typeof value.speakers === 'object' ? value.speakers : {}).filter(([label, name]) => label.length <= 60 && isText(name, 60)).slice(0, 100));
  const note = {
    ...base, schema: model.SCHEMA_VERSION, parts, segments, revision: Math.max(1, count(value.revision)), speakers, claims: each(value.claims, cleanClaims).slice(0, LIMITS.claims), history: [], stages: {},
    ...Object.fromEntries(['summaryRevision', 'claimsRevision', 'followUpRevision'].filter(key => Number.isInteger(value[key])).map(key => [key, value[key]])), ...(isText(value.summaryUpdatedAt, 40) ? { summaryUpdatedAt: value.summaryUpdatedAt } : {}),
  };
  // The text always matches the lines it is built from.
  return { ...note, transcript: model.textFromSegments(note) };
}

function createMeetingNotesStore(filePath, io) {
  let queue = Promise.resolve();
  let cache = null; // { stamp, state } while the file on disk is the one last read
  const serialised = new WeakMap();
  const legacyBackup = path.join(path.dirname(filePath), `${path.basename(filePath, '.json')}.before-1.4.json`);
  const stringify = note => { let text = serialised.get(note); if (!text) { text = JSON.stringify(note); serialised.set(note, text); } return text; };
  const stamp = async () => {
    if (typeof io.stat !== 'function') return '';
    try { const info = await io.stat(filePath); return `${info.mtimeMs}:${info.size}`; } catch { return ''; }
  };

  async function load() {
    const current = await stamp();
    if (current && cache?.stamp === current) return cache.state;
    let raw;
    try { raw = await io.readFile(filePath, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return { legacy: false, notes: [], unreadable: [] }; throw error; }
    const state = { ...decodeNotesFile(raw), raw: undefined };
    if (state.legacy) state.raw = raw;
    if (current) cache = { stamp: current, state };
    return state;
  }

  // The file exactly as 1.3.0 left it is kept beside the new one and read back
  // before anything is rewritten, so the old version can always be restored.
  async function backUpLegacy(raw) {
    try { if (await io.readFile(legacyBackup, 'utf8') === raw) return; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    let target = legacyBackup;
    try { await io.readFile(target, 'utf8'); target = legacyBackup.replace(/\.json$/, `.${Date.now()}.json`); } catch { /* first backup */ }
    await io.writeFile(target, raw, { encoding: 'utf8', flush: true });
    if (await io.readFile(target, 'utf8') !== raw) throw new Error('The meeting notes could not be backed up, so they were left unchanged');
  }

  async function save(state) {
    await io.mkdir(path.dirname(filePath), { recursive: true });
    if (state.legacy) await backUpLegacy(state.raw);
    const temp = `${filePath}.${process.pid}.tmp`;
    await io.writeFile(temp, encodeNotesFile(state, stringify), { encoding: 'utf8', flush: true });
    await io.rename(temp, filePath);
    const next = { legacy: false, notes: state.notes, unreadable: state.unreadable };
    const written = await stamp();
    cache = written ? { stamp: written, state: next } : null;
  }

  function mutate(action) {
    const result = queue.then(action);
    queue = result.catch(() => undefined);
    return result;
  }

  // Replaces one note with what `change` returns. Rows are never edited in place.
  function changeNote(id, change) {
    if (typeof id !== 'string' || id.length > 64) return Promise.reject(new Error('Invalid meeting note'));
    return mutate(async () => {
      const state = await load();
      const index = state.notes.findIndex(note => note.id === id);
      if (index < 0) throw new Error('Meeting note was not found');
      const changed = await change(state.notes[index]);
      if (changed === state.notes[index]) return changed;
      const next = { ...changed, updatedAt: new Date().toISOString() };
      const notes = state.notes.slice();
      notes[index] = next;
      await save({ ...state, notes });
      return next;
    });
  }

  function tooLong(value, name) {
    if (typeof value !== 'string') throw new Error(`Invalid meeting ${name}`);
    if (value.length > LIMITS[name]) throw new Error(`The ${name === 'thoughts' ? 'note text' : name} is too long to save (${value.length.toLocaleString('en')} characters; the limit is ${LIMITS[name].toLocaleString('en')}). Nothing was changed.`);
  }

  const matches = (note, needle) => [note.title, note.thoughts, note.transcript, note.summary, ...(note.actions || []).map(item => item.text), ...(note.highlights || []).map(item => item.label)].some(value => String(value || '').toLocaleLowerCase().includes(needle));
  const newestFirst = notes => notes.slice().reverse();

  function select(notes, { query = '', from = '', to = '', ids = null } = {}) {
    const needle = String(query).trim().toLocaleLowerCase();
    const after = from ? Date.parse(from) : -Infinity, before = to ? Date.parse(to) : Infinity;
    const wanted = ids ? new Map(ids.map((id, index) => [id, index])) : null;
    const found = newestFirst(notes).filter(note => {
      if (wanted && !wanted.has(note.id)) return false;
      const at = Date.parse(note.createdAt);
      if ((after > -Infinity || before < Infinity) && !(at >= after && at < before)) return false;
      return !needle || matches(note, needle);
    });
    return wanted ? found.sort((a, b) => wanted.get(a.id) - wanted.get(b.id)) : found;
  }

  function applyPatch(note, patch) {
    const next = { ...note, ...patch, title: patch.title?.trim() || note.title };
    // A transcript written as plain text becomes the new timed revision.
    if ('transcript' in patch && patch.transcript !== note.transcript) {
      const old = new Map((note.segments || []).map(segment => [`${Math.floor(segment.start)} ${segment.text}`, segment]));
      const parts = note.parts || [];
      const segments = model.segmentsFromText(patch.transcript, { idPrefix: `x${(note.revision || 0) + 1}-`, partFor: block => parts[block]?.id || '' }).map(segment => old.get(`${segment.start} ${segment.text}`) || segment);
      Object.assign(next, { segments, revision: (note.revision || 0) + 1, transcript: patch.transcript });
    }
    // One audio path set the old way is the note's newest part.
    if (patch.recordingPath && !(note.parts || []).some(part => part.path === patch.recordingPath)) {
      const start = model.timelineEnd(note);
      const end = Math.max(start, patch.durationSeconds ?? note.durationSeconds ?? 0);
      next.parts = [...(note.parts || []), cleanPart({ start, end, path: patch.recordingPath, source: 'capture' }, (note.parts || []).length + 1)];
    }
    if ('followUp' in patch) next.followUpRevision = note.revision || 0;
    return next;
  }

  return Object.freeze({
    legacyBackup,

    // Converts a 1.3.0 file once, checking that nothing was lost on the way.
    migrate() {
      return mutate(async () => {
        const state = await load();
        if (!state.legacy) return { migrated: false, count: state.notes.length };
        const original = JSON.parse(state.raw);
        const tasks = notes => notes.reduce((total, note) => total + (Array.isArray(note?.actions) ? note.actions.length * 1000 + note.actions.filter(item => item?.done).length : 0), 0);
        if (state.notes.length + state.unreadable.length !== original.length || tasks(state.notes) !== tasks(original.filter(usable))) throw new Error('The meeting notes could not be upgraded safely, so they were left unchanged');
        await save(state);
        const check = decodeNotesFile(await io.readFile(filePath, 'utf8'));
        if (check.notes.length !== state.notes.length || check.notes.some((note, index) => note.id !== state.notes[index].id || note.transcript !== state.notes[index].transcript)) {
          await io.writeFile(filePath, state.raw, { encoding: 'utf8', flush: true });
          cache = null;
          throw new Error('The upgraded meeting notes did not match, so the original file was put back');
        }
        return { migrated: true, count: state.notes.length, unreadable: state.unreadable.length, backup: legacyBackup };
      });
    },

    async list(query = '') { return select((await load()).notes, { query }); },
    async all() { return (await load()).notes; },
    async get(id) { return (await load()).notes.find(note => note.id === id) || null; },
    async page(options = {}) {
      const found = select((await load()).notes, options);
      const offset = Math.max(0, Number.isInteger(options.offset) ? options.offset : 0);
      const limit = Math.min(LIMITS.pageSize, Math.max(1, Number.isInteger(options.limit) ? options.limit : 50));
      return { notes: found.slice(offset, offset + limit).map(rowOf), total: found.length, offset };
    },

    create(title = 'New meeting note') {
      return mutate(async () => {
        if (typeof title !== 'string' || !title.trim() || title.trim().length > 200) throw new Error('Meeting title must be 1–200 characters');
        const now = new Date().toISOString();
        const note = {
          id: randomUUID(), title: title.trim(), createdAt: now, updatedAt: now, status: 'draft', durationSeconds: 0, recordingPath: '', model: '', language: '', transcript: '', thoughts: '', summary: '', summaryType: 'concise', chat: [], template: 'general', highlights: [], actions: [], followUp: '', translation: null, audioDeleted: false,
          schema: model.SCHEMA_VERSION, parts: [], segments: [], revision: 0, speakers: {}, claims: [], history: [], stages: {},
        };
        const state = await load();
        await save({ ...state, notes: [...state.notes, note] });
        return note;
      });
    },

    update(id, patch) {
      if (typeof id !== 'string' || id.length > 64 || !patch || typeof patch !== 'object' || Array.isArray(patch)) return Promise.reject(new Error('Invalid meeting note update'));
      const allowed = new Set(['title', 'thoughts', 'transcript', 'recordingPath', 'durationSeconds', 'model', 'language', 'status', 'template', 'highlights', 'actions', 'claims', 'followUp', 'translation', 'audioDeleted']);
      if (Object.keys(patch).some(key => !allowed.has(key))) return Promise.reject(new Error('Unsupported meeting note field'));
      try {
        if ('title' in patch && (typeof patch.title !== 'string' || !patch.title.trim() || patch.title.trim().length > 200)) throw new Error('Meeting title must be 1–200 characters');
        for (const key of ['thoughts', 'transcript']) if (key in patch) tooLong(patch[key], key);
        if ('recordingPath' in patch && (typeof patch.recordingPath !== 'string' || patch.recordingPath.length > 2048 || (patch.recordingPath && !path.isAbsolute(patch.recordingPath)))) throw new Error('Invalid meeting audio path');
        if ('durationSeconds' in patch && (!Number.isInteger(patch.durationSeconds) || patch.durationSeconds < 0 || patch.durationSeconds > 86400)) throw new Error('Invalid meeting duration');
        if ('status' in patch && !STATUSES.has(patch.status)) throw new Error('Invalid meeting status');
        if ('template' in patch && !TEMPLATES.has(patch.template)) throw new Error('Invalid meeting template');
        if ('audioDeleted' in patch && typeof patch.audioDeleted !== 'boolean') throw new Error('Invalid meeting audio flag');
        if ('followUp' in patch && !isText(patch.followUp, LIMITS.summary)) throw new Error('Invalid meeting follow-up');
        if ('highlights' in patch) patch = { ...patch, highlights: cleanHighlights(patch.highlights) };
        if ('actions' in patch) patch = { ...patch, actions: cleanActions(patch.actions) };
        if ('claims' in patch) patch = { ...patch, claims: cleanClaims(patch.claims) };
        if ('translation' in patch) patch = { ...patch, translation: patch.translation === null ? null : cleanTranslation(patch.translation) };
      } catch (error) { return Promise.reject(error); }
      return changeNote(id, note => applyPatch(note, patch));
    },

    // Marks are appended one at a time so two quick presses can never
    // overwrite each other, and a full list says so.
    addMark(id, mark) {
      return changeNote(id, note => ({ ...note, highlights: cleanHighlights([...(note.highlights || []), { at: mark?.at, label: mark?.label ?? '' }]) }));
    },

    // Adds one finished recording to the end of the meeting's timeline.
    addPart(id, part) {
      return changeNote(id, note => {
        const parts = note.parts || [];
        if (parts.length >= LIMITS.parts) throw new Error('This note has too many recordings. Start a new note to record more.');
        if (part?.id && parts.some(item => item.id === part.id)) return note;
        // Text kept from a recording that has no audio still occupies its time.
        const start = Math.max(model.timelineEnd(note), !parts.length && note.transcript ? note.durationSeconds || 0 : 0);
        const length = Math.max(0, Number(part?.duration) || 0);
        const added = cleanPart({ ...part, start, end: start + length }, parts.length + 1);
        return { ...note, parts: [...parts, added], recordingPath: added.path || note.recordingPath, durationSeconds: Math.min(86400, Math.round(added.end)), audioDeleted: false };
      });
    },
    updatePart(id, partId, patch) {
      return changeNote(id, note => {
        const index = (note.parts || []).findIndex(part => part.id === partId);
        if (index < 0) throw new Error('That recording is no longer part of this note');
        const parts = note.parts.slice();
        parts[index] = cleanPart({ ...parts[index], ...patch, id: partId }, parts[index].sequence);
        return { ...note, parts, durationSeconds: Math.min(86400, Math.round(Math.max(...parts.map(part => part.end)))) };
      });
    },

    // Stores what was recognised in one part. Other parts, and lines the user
    // corrected, are left alone; the outgoing transcript is kept in history.
    setPartTranscript(id, partId, result) {
      return changeNote(id, note => {
        const part = (note.parts || []).find(item => item.id === partId);
        if (!part) throw new Error('That recording is no longer part of this note');
        const fresh = model.buildSegments(result, part, (note.revision || 0) + 1);
        const had = (note.segments || []).some(segment => segment.partId === partId);
        const segments = model.mergePart(note.segments || [], fresh, partId);
        if (segments.length > LIMITS.segments) throw new Error('This transcript is too long to save in one note.');
        const next = model.withTranscript(note, segments, { reason: 'Transcribed again', archive: had });
        tooLong(next.transcript, 'transcript');
        return { ...next, ...(isText(result?.language, 32) ? { language: result.language } : {}), ...(isText(result?.model, 64) ? { model: result.model } : {}), ...(isText(result?.engine, 16) ? { engine: result.engine } : {}) };
      });
    },
    editTranscript(id, edit) {
      return changeNote(id, note => {
        switch (edit?.type) {
          case 'text': return model.editSegment(note, edit.segmentId, edit.text);
          case 'rename': return model.renameSpeaker(note, edit.label, edit.name);
          case 'assign': return model.assignSpeaker(note, edit.segmentIds, edit.name);
          case 'split': return model.splitSegment(note, edit.segmentId, edit.offset);
          case 'merge': return model.mergeSegment(note, edit.segmentId);
          case 'restore': return model.restoreRevision(note, edit.revision);
          default: throw new Error('Unsupported transcript edit');
        }
      });
    },

    setSummary(id, text, type, details = {}) {
      if (typeof text !== 'string' || !text.trim() || text.length > LIMITS.summary || !SUMMARY_TYPES.has(type)) return Promise.reject(new Error('Invalid meeting summary'));
      return changeNote(id, note => ({
        ...note, summary: text.trim(), summaryType: type, status: 'ready', summaryRevision: Number.isInteger(details.revision) ? details.revision : note.revision || 0, summaryUpdatedAt: new Date().toISOString(),
        summaryCoverage: details.coverage || null, summaryModel: isText(details.model, 128) ? details.model : '',
      }));
    },

    // Replaces what the AI suggested before. Anything the user added, edited,
    // ticked off or dismissed is kept exactly as they left it.
    setClaims(id, { claims = [], actions = [], revision, coverage = null } = {}) {
      let freshClaims, freshActions;
      try { freshClaims = cleanClaims(claims); freshActions = cleanActions(actions); } catch (error) { return Promise.reject(error); }
      const key = text => text.toLocaleLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
      const sameSource = (a, b) => (a.segmentIds || []).some(item => (b.segmentIds || []).includes(item));
      return changeNote(id, note => {
        const keep = (note.actions || []).filter(item => item.manual || item.edited || item.done || !item.segmentIds?.length);
        const keptClaims = (note.claims || []).filter(item => item.manual || item.edited || item.dismissed);
        const isKnown = (item, kept) => kept.some(old => key(old.text) === key(item.text) || (sameSource(old, item) && (old.edited || old.done || old.dismissed)));
        return {
          ...note,
          actions: cleanActions([...keep, ...freshActions.filter(item => !isKnown(item, keep))]),
          claims: cleanClaims([...keptClaims, ...freshClaims.filter(item => !isKnown(item, keptClaims.filter(old => old.kind === item.kind)))]),
          claimsRevision: Number.isInteger(revision) ? revision : note.revision || 0, claimsCoverage: coverage,
        };
      });
    },

    // Transcript, recap, tasks and deletion each report their own result, so
    // one failure can never be announced as overall success.
    setStage(id, stage, state, message = '') {
      if (!model.STAGES.includes(stage) || !model.STAGE_STATES.includes(state) || !isText(message, 500)) return Promise.reject(new Error('Invalid meeting stage'));
      return changeNote(id, note => ({ ...note, ...(stage === 'transcript' ? { status: state === 'running' ? 'processing' : state === 'failed' ? 'error' : 'ready' } : {}), stages: { ...(note.stages || {}), [stage]: { state, ...(message ? { message } : {}), at: new Date().toISOString() } } }));
    },

    /** Resolves when every change asked for so far has been written. */
    settled: () => mutate(async () => undefined).catch(() => undefined),

    // Audio the user deleted elsewhere (Clear recordings) is no longer offered.
    forgetAudio(isGone) {
      return mutate(async () => {
        const state = await load();
        let count = 0;
        const notes = state.notes.map(note => {
          if (!(note.parts || []).some(part => part.path && isGone(part.path))) return note;
          count += 1;
          const parts = note.parts.map(part => (part.path && isGone(part.path) ? { ...part, path: '', status: 'deleted' } : part));
          const left = parts.filter(part => part.path);
          return { ...note, parts, recordingPath: left.at(-1)?.path || '', audioDeleted: !left.length, updatedAt: new Date().toISOString() };
        });
        if (count) await save({ ...state, notes });
        return count;
      });
    },

    appendChat(id, entry) {
      if (!entry || typeof entry.question !== 'string' || !entry.question.trim() || entry.question.length > 2000 || typeof entry.answer !== 'string' || !entry.answer.trim() || entry.answer.length > LIMITS.summary) return Promise.reject(new Error('Invalid meeting question or answer'));
      let saved;
      return changeNote(id, note => {
        const chat = Array.isArray(note.chat) ? note.chat : [];
        if (chat.length >= LIMITS.chat) throw new Error('This note is full of saved questions. Start a new note to ask more.');
        saved = { question: entry.question.trim(), answer: entry.answer.trim(), createdAt: new Date().toISOString(), revision: note.revision || 0, ...(sourceIds(entry.segmentIds).length ? { segmentIds: sourceIds(entry.segmentIds) } : {}) };
        return { ...note, chat: [...chat, saved] };
      }).then(() => saved);
    },

    // Notes left "recording" or "processing" by a crash or forced quit can never
    // finish on their own; surface them for retry instead of spinning forever.
    recoverInterrupted() {
      return mutate(async () => {
        const state = await load();
        let count = 0;
        const notes = state.notes.map(note => {
          const running = Object.entries(note.stages || {}).some(([, stage]) => stage.state === 'running');
          if (note.status !== 'recording' && note.status !== 'processing' && !running) return note;
          if (note.status === 'recording' || note.status === 'processing') count += 1;
          const stages = Object.fromEntries(Object.entries(note.stages || {}).map(([key, stage]) => [key, stage.state === 'running' ? { ...stage, state: 'failed', message: 'Syllorbit closed before this finished.' } : stage]));
          return { ...note, stages, status: note.status === 'recording' || note.status === 'processing' ? (note.recordingPath ? 'error' : 'draft') : note.status, updatedAt: new Date().toISOString() };
        });
        if (notes.some((note, index) => note !== state.notes[index])) await save({ ...state, notes });
        return count;
      });
    },

    remove(id) {
      if (typeof id !== 'string' || id.length > 64) return Promise.resolve(false);
      return mutate(async () => {
        const state = await load();
        const notes = state.notes.filter(note => note.id !== id);
        if (notes.length === state.notes.length) return false;
        await save({ ...state, notes });
        return true;
      });
    },
  });
}

module.exports = { SUMMARY_TYPES, STATUSES, TEMPLATES, LIMITS, FILE_FORMAT, createMeetingNotesStore, cleanActions, cleanClaims, cleanImportedNote, decodeNotesFile, encodeNotesFile, rowOf };
