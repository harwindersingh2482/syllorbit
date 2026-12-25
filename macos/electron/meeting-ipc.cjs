// The only way the app window can reach meetings. Every request is checked
// for its sender, shape and length here, and files are only ever chosen by the
// main process or looked up from the note itself.

const path = require('node:path');
const { SUMMARY_GUIDANCE } = require('./meeting-notes-ai.cjs');
const { buildMeetingMarkdown, buildShareSummary, buildTranscriptText, buildVtt, safeFileName, SHARE_SECTIONS } = require('./meeting-notes-export.cjs');
const { rowOf } = require('./meeting-notes-store.cjs');
const { locate, staleParts } = require('./meeting-model.cjs');
const { resolveRecordingPath } = require('./recording-path.cjs');
const { IMPORT_EXTENSIONS, importRecordingFile } = require('./import-audio.cjs');

const id = value => typeof value === 'string' && value.length > 0 && value.length <= 64;
const text = (value, max) => typeof value === 'string' && value.length <= max;
const seconds = value => Number.isFinite(value) && value >= 0 && value <= 86400;
const object = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const optional = (value, check) => value === undefined || check(value);
const date = value => value === '' || (text(value, 40) && !Number.isNaN(Date.parse(value)));
const EDITABLE = new Set(['title', 'thoughts', 'template', 'highlights', 'actions', 'claims', 'followUp', 'translation']);
const MAX_READ_BYTES = 2 * 1024 * 1024 * 1024;

// What the window receives: earlier transcript versions are listed, not sent.
const viewNote = note => (note ? { ...note, history: (note.history || []).map(({ segments, ...item }) => ({ ...item, lines: segments.length })), stale: staleParts(note) } : note);

function registerMeetingIpc({ handle, handleTracked = handle, trusted, service, store, ai, index, recordingsDir, documentsDir, dialog, window, io, diagnostic = () => {}, languages = new Set(['auto']) }) {
  const guard = (check, action, name) => async (event, ...args) => {
    if (!trusted(event) || !check(...args)) throw new Error(`Invalid ${name}`);
    return action(...args);
  };
  const on = (channel, name, check, action) => handle(channel, guard(check, action, name));
  const long = (channel, name, check, action) => handleTracked(channel, guard(check, action, name));
  const load = async noteId => { const note = await store.get(noteId); if (!note) throw new Error('Meeting note was not found'); return note; };
  const run = async result => ({ ...result, note: viewNote(result.note) });

  // ---- Reading ------------------------------------------------------------------
  on('meeting-notes:page', 'meeting list request', (query = {}) => object(query) && optional(query.query, value => text(value, 500)) && optional(query.from, date) && optional(query.to, date) && optional(query.offset, Number.isInteger) && optional(query.limit, Number.isInteger), (query = {}) => store.page(query));
  on('meeting-notes:get', 'meeting request', id, async noteId => viewNote(await store.get(noteId)));
  // One search for the whole library: passages with their meeting, time and quote.
  on('meeting-notes:search', 'meeting search', args => object(args) && text(args.query, 500) && optional(args.from, date) && optional(args.to, date) && optional(args.noteId, value => value === '' || id(value)), async ({ query, from, to, noteId }) => {
    await index.sync(await store.all());
    const scope = { ...(from ? { from } : {}), ...(to ? { to } : {}), ...(noteId ? { noteIds: [noteId] } : {}) };
    const found = index.search(query, { limit: 60, ...scope });
    const rows = new Map((await store.all()).map(note => [note.id, note]));
    return { ...found, hits: found.hits.map(hit => ({ ...hit, row: rows.has(hit.noteId) ? rowOf(rows.get(hit.noteId)) : null })) };
  });

  // ---- Writing ------------------------------------------------------------------
  on('meeting-notes:create', 'meeting title', title => text(title, 200), async title => viewNote(await store.create(title)));
  on('meeting-notes:update', 'meeting note update', args => object(args) && id(args.id) && object(args.patch) && Object.keys(args.patch).every(key => EDITABLE.has(key)), async ({ id: noteId, patch }) => viewNote(service.changed(await store.update(noteId, patch))));
  on('meeting-notes:edit-transcript', 'transcript edit', args => object(args) && id(args.id) && object(args.edit) && JSON.stringify(args.edit).length <= 40000, async ({ id: noteId, edit }) => viewNote(service.changed(await store.editTranscript(noteId, edit))));
  on('meeting-notes:delete', 'meeting note id', id, noteId => service.remove(noteId));
  on('meeting-notes:delete-audio', 'meeting note id', id, async noteId => viewNote(await service.deleteAudio(noteId)));

  // ---- Recording ----------------------------------------------------------------
  on('meeting:start', 'recording request', args => object(args) && optional(args.noteId, value => value === '' || id(value)) && optional(args.title, value => text(value, 200)) && text(args.mimeType, 100) && object(args.inputs), async args => { const started = await service.start(args); return { ...started, note: viewNote(started.note) }; });
  on('meeting:append', 'recording data', args => object(args) && id(args.recordingId) && Number.isInteger(args.sequence) && (args.bytes instanceof Uint8Array || args.bytes instanceof ArrayBuffer) && seconds(args.seconds) && optional(args.levels, value => Array.isArray(value) && value.length <= 2000), ({ recordingId, ...piece }) => service.append(recordingId, piece));
  on('meeting:gap', 'recording note', args => object(args) && id(args.recordingId) && seconds(args.at) && text(args.reason, 100) && optional(args.seconds, Number.isFinite), ({ recordingId, ...entry }) => service.gap(recordingId, entry));
  on('meeting:mark-moment', 'mark', args => object(args) && id(args.id) && seconds(args.at) && text(args.label, 200), async ({ id: noteId, at, label }) => viewNote(await service.mark(noteId, { at, label })));
  on('meeting:finish', 'recording request', args => object(args) && id(args.recordingId) && seconds(args.seconds), async ({ recordingId, seconds: length }) => run(await service.finish(recordingId, { seconds: length })));
  on('meeting:cancel', 'recording request', id, async recordingId => viewNote(await service.cancel(recordingId)));
  // A window that has just opened cannot be recording, so anything still open
  // was left behind by one that closed or crashed.
  on('meeting:pending', 'recovery request', fresh => optional(fresh, value => typeof value === 'boolean'), async fresh => { if (fresh) await service.suspend(); return service.pending(); });
  on('meeting:recover', 'recovery request', id, async recordingId => run(await service.recover(recordingId)));
  on('meeting:discard-pending', 'recovery request', id, recordingId => service.discard(recordingId));
  on('meeting:export-pending', 'recovery request', id, async recordingId => {
    const choice = await dialog.showSaveDialog(window(), { title: 'Save the recovered audio', defaultPath: path.join(documentsDir(), 'Recovered meeting.webm'), filters: [{ name: 'Audio', extensions: ['webm', 'ogg'] }] });
    if (choice.canceled || !choice.filePath) return { exported: false };
    return { exported: true, ...(await service.exportPartial(recordingId, choice.filePath)) };
  });

  // The sound behind one moment: which recording, and where inside it.
  on('meeting:audio', 'audio request', args => object(args) && id(args.id) && optional(args.partId, value => text(value, 64)) && optional(args.at, seconds), async ({ id: noteId, partId, at }) => {
    const note = await load(noteId);
    const spot = partId ? { part: note.parts.find(part => part.id === partId), local: 0 } : locate(note, at || 0);
    if (!spot?.part) throw new Error('This note has no recording');
    const { part, local } = spot;
    if (!part.path) return { available: false, partId: part.id, sequence: part.sequence, reason: part.status === 'deleted' ? 'The audio was deleted.' : 'This recording was not kept by the earlier version, so it cannot be played.' };
    let bytes;
    try {
      const file = await resolveRecordingPath(recordingsDir(), part.path, io);
      const info = await io.stat(file);
      if (!info.size || info.size > MAX_READ_BYTES) throw new Error('This audio file cannot be opened');
      bytes = await io.readFile(file);
    } catch (error) { if (error?.code === 'ENOENT') return { available: false, partId: part.id, sequence: part.sequence, reason: 'The audio file is missing from this computer.' }; throw error; }
    return { available: true, partId: part.id, sequence: part.sequence, local, start: part.start, end: part.end, approximate: part.approximate === true, extension: path.extname(part.path).slice(1).toLowerCase(), bytes };
  });

  // ---- Processing ----------------------------------------------------------------
  const provider = value => value === '' || id(value);
  long('meeting:process', 'processing request', args => object(args) && id(args.id) && optional(args.providerId, provider) && optional(args.language, value => languages.has(value)) && optional(args.summaryType, value => Object.hasOwn(SUMMARY_GUIDANCE, value))
    && optional(args.steps, value => Array.isArray(value) && value.length <= 3 && value.every(step => ['transcript', 'recap', 'tasks'].includes(step))) && optional(args.partIds, value => Array.isArray(value) && value.length <= 200 && value.every(id)), async ({ id: noteId, ...options }) => run(await service.process(noteId, options)));
  long('meeting-notes:ask', 'meeting question', args => object(args) && id(args.id) && id(args.providerId) && text(args.question, 2000), async ({ id: noteId, providerId, question }) => {
    const result = await ai.ask(providerId, await load(noteId), question);
    if (!result.noEvidence) await store.appendChat(noteId, { question, answer: result.text, segmentIds: (result.sources || []).map(source => source.segmentId).filter(Boolean) });
    return result;
  });
  long('meeting-notes:ask-all', 'question', args => object(args) && provider(args.providerId) && text(args.question, 2000) && optional(args.from, date) && optional(args.to, date), async ({ providerId, question, from, to }) => {
    const notes = await store.all();
    diagnostic('meeting.ask-all', 'info', { notes: notes.length });
    return ai.askAll(providerId, notes, question, { ...(from ? { from } : {}), ...(to ? { to } : {}) });
  });
  long('meeting-notes:follow-up', 'follow-up request', args => object(args) && id(args.id) && id(args.providerId), async ({ id: noteId, providerId }) => viewNote(service.changed(await store.update(noteId, { followUp: (await ai.followUp(providerId, await load(noteId))).text }))));
  long('meeting-notes:translate', 'translation request', args => object(args) && id(args.id) && id(args.providerId) && text(args.language, 40), async ({ id: noteId, providerId, language }) => {
    const note = await load(noteId);
    const { text: translated } = await ai.translate(providerId, note, language);
    return viewNote(service.changed(await store.update(noteId, { translation: { language, text: translated, ofSummary: note.summaryUpdatedAt || '' } })));
  });
  long('meeting-notes:import-file', 'import request', (noteId = '') => noteId === '' || id(noteId), async (noteId = '') => {
    const choice = await dialog.showOpenDialog(window(), { title: 'Import a recording', properties: ['openFile'], filters: [{ name: 'Audio or video', extensions: IMPORT_EXTENSIONS }, { name: 'All files', extensions: ['*'] }] });
    if (choice.canceled || !choice.filePaths?.[0]) return { imported: false };
    const saved = await importRecordingFile({ recordingsDir: recordingsDir(), sourcePath: choice.filePaths[0], io });
    diagnostic('meeting.imported', 'info', { bytes: saved.bytes, extension: path.extname(saved.name) });
    let note = null;
    try {
      note = noteId ? await load(noteId) : await store.create(saved.originalName.replace(/\.[^.]+$/, '').slice(0, 200) || 'Imported recording');
      return { imported: true, name: saved.originalName, note: viewNote(await service.addImport(note.id, saved)) };
    } catch (error) { await io.unlink(saved.path).catch(() => undefined); if (note && !noteId) await store.remove(note.id); throw error; }
  });

  // ---- Sharing and keeping -----------------------------------------------------------
  const sections = value => object(value) && Object.entries(value).every(([key, on]) => SHARE_SECTIONS.some(section => section.id === key) && typeof on === 'boolean');
  on('meeting-notes:share-preview', 'share request', args => object(args) && id(args.id) && optional(args.include, sections), async ({ id: noteId, include }) => buildShareSummary(await load(noteId), include));
  const FORMATS = {
    share: { extension: 'md', title: 'Save summary to share', build: (note, include) => buildShareSummary(note, include).text }, archive: { extension: 'md', title: 'Save full archive', build: buildMeetingMarkdown },
    text: { extension: 'txt', title: 'Save transcript', build: buildTranscriptText }, vtt: { extension: 'vtt', title: 'Save captions', build: buildVtt },
  };
  on('meeting-notes:export', 'meeting note export', args => object(args) && id(args.id) && Object.hasOwn(FORMATS, args.format) && optional(args.include, sections), async ({ id: noteId, format, include }) => {
    const note = await load(noteId);
    const { extension, title, build } = FORMATS[format];
    const content = build(note, format === 'share' ? include : undefined);
    const choice = await dialog.showSaveDialog(window(), { title, defaultPath: path.join(documentsDir(), safeFileName(note.title, extension)), filters: [{ name: extension === 'md' ? 'Markdown' : extension === 'vtt' ? 'Captions' : 'Text', extensions: [extension] }] });
    if (choice.canceled || !choice.filePath) return { exported: false };
    await io.writeFile(choice.filePath, content, { encoding: 'utf8', flag: 'w' });
    diagnostic('meeting.exported', 'info', { result: 'success', format });
    return { exported: true, name: path.basename(choice.filePath) };
  });
}

module.exports = { registerMeetingIpc, viewNote };
