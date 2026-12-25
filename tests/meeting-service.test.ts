import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { createMeetingJournal } = require('../electron/meeting-journal.cjs');
const { createMeetingNotesStore } = require('../electron/meeting-notes-store.cjs');
const { createMeetingService } = require('../electron/meeting-service.cjs');
const { registerMeetingIpc } = require('../electron/meeting-ipc.cjs');
const { createPassageIndex } = require('../electron/passage-index.cjs');

let dir: string;
const journals: { suspend: () => Promise<void> }[] = [];
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'syllorbit-meeting-')); fs.mkdirSync(path.join(dir, 'recordings')); });
afterEach(async () => { for (const journal of journals.splice(0)) await journal.suspend(); fs.rmSync(dir, { recursive: true, force: true }); });

const head = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);
const complete = { complete: true, missing: [], processed: [], total: 1 };

function setup(options: { settings?: Record<string, unknown>; ai?: Record<string, unknown>; transcribe?: any; io?: Record<string, unknown> } = {}) {
  const io = { ...fs.promises, ...options.io };
  const recordingsDir = path.join(dir, 'recordings');
  const store = createMeetingNotesStore(path.join(dir, 'meeting-notes.json'), fs.promises);
  const journal = createMeetingJournal({ root: path.join(dir, 'meeting-journal'), recordingsDir, io: fs.promises });
  journals.push(journal);
  const settings = { meetingAudioRule: 'keep', meetingAudioDays: 0, ...options.settings };
  const transcribe = options.transcribe || vi.fn(async ({ durationSeconds }: any) => ({ text: 'Hello there.', language: 'en', model: 'base', engine: 'local', segments: [{ start: 0, end: 2, text: 'Hello there.' }, { start: Math.max(2, (durationSeconds || 10) - 5), end: durationSeconds || 10, text: 'Goodbye now.' }] }));
  const ai = {
    summarize: vi.fn(async (_p: string, note: any) => ({ text: 'A short recap', coverage: complete, model: 'm', revision: note.transcriptRevision })),
    claims: vi.fn(async (_p: string, note: any) => ({ claims: [], actions: [{ text: 'Send the brief', owner: 'Mira', due: '', done: false, segmentIds: [note.segments[0].id] }], coverage: complete, model: 'm', revision: note.transcriptRevision })),
    ask: vi.fn(async () => ({ text: '', noEvidence: true, missing: ['pricing'] })),
    ...options.ai,
  };
  const events: any[] = [];
  const service = createMeetingService({ store, journal, ai, index: createPassageIndex(), transcribe, settings: { get: async () => settings }, recordingsDir, io, emit: (event: any) => events.push(event) });
  return { service, store, journal, settings, transcribe, ai, events, recordingsDir, io };
}

async function record(service: any, seconds: number, extra: Record<string, unknown> = {}) {
  const started = await service.start({ mimeType: 'audio/webm;codecs=opus', inputs: { microphone: true, computer: true }, ...extra });
  await service.append(started.recordingId, { sequence: 1, bytes: Buffer.concat([head, Buffer.alloc(300, 1)]), seconds: seconds / 2, levels: [[0, 0.3, 0], [seconds / 2, 0, 0.4]] });
  await service.append(started.recordingId, { sequence: 2, bytes: Buffer.alloc(300, 2), seconds });
  return started;
}

describe('a meeting from first sound to finished notes', () => {
  it('puts a second recording after the first and labels which input was heard', async () => {
    const { service, store } = setup();
    const first = await record(service, 1200);
    expect(first.note.status).toBe('recording');
    await service.finish(first.recordingId, { seconds: 1200 });
    const second = await record(service, 300, { noteId: first.note.id });
    expect(second.start).toBe(1200);
    await service.finish(second.recordingId, { seconds: 300 });
    const { note, ok } = await service.process(first.note.id, { providerId: 'p', language: 'auto' });
    expect(ok).toBe(true);
    expect(note.parts.map((part: any) => [part.start, part.end])).toEqual([[0, 1200], [1200, 1500]]);
    expect(note.segments.map((line: any) => [line.start, line.speaker])).toEqual([[0, 'Microphone'], [1195, 'Computer'], [1200, 'Microphone'], [1495, 'Computer']]);
    expect(note.stages).toMatchObject({ transcript: { state: 'ready' }, recap: { state: 'ready' }, tasks: { state: 'ready' } });
    expect((await store.get(note.id)).actions).toMatchObject([{ text: 'Send the brief', owner: 'Mira' }]);
  });

  it('never calls a run finished when the tasks failed, and keeps the recap', async () => {
    const { service } = setup({ ai: { claims: vi.fn(async () => { throw new Error('The provider is busy'); }) } });
    const { note: { id }, recordingId } = await record(service, 60);
    await service.finish(recordingId, { seconds: 60 });
    const result = await service.process(id, { providerId: 'p' });
    expect(result.ok).toBe(false);
    expect(result.message).toBe('Your transcript is saved. The task list did not finish. You can try again.');
    expect(result.note).toMatchObject({ summary: 'A short recap', stages: { recap: { state: 'ready' }, tasks: { state: 'failed', message: 'The provider is busy' } } });
  });

  it('works without an AI and says what is missing', async () => {
    const { service, ai } = setup();
    const { note: { id }, recordingId } = await record(service, 60);
    await service.finish(recordingId, { seconds: 60 });
    const result = await service.process(id, { providerId: '' });
    expect(result).toMatchObject({ ok: true, note: { status: 'ready', stages: { transcript: { state: 'ready' }, recap: { state: 'skipped' }, tasks: { state: 'skipped' } } } });
    expect(result.message).toContain('Choose an AI in Settings');
    expect(ai.summarize).not.toHaveBeenCalled();
  });

  it('retries only the part that failed', async () => {
    let calls = 0;
    const transcribe = vi.fn(async ({ recordingPath }: any) => { calls += 1; if (calls === 2) throw new Error('The model stopped'); return { text: 'Words', segments: [{ start: 0, end: 3, text: `Words ${path.basename(recordingPath).length}` }], language: 'en' }; });
    const { service } = setup({ transcribe });
    const one = await record(service, 60);
    await service.finish(one.recordingId, { seconds: 60 });
    const two = await record(service, 30, { noteId: one.note.id });
    await service.finish(two.recordingId, { seconds: 30 });
    const first = await service.process(one.note.id, { providerId: '' });
    expect(first.note.stages.transcript).toMatchObject({ state: 'partial', message: expect.stringContaining('The model stopped') });
    expect(first.ok).toBe(false);
    const again = await service.process(one.note.id, { providerId: '' });
    expect(transcribe).toHaveBeenCalledTimes(3);
    expect(again.note.stages.transcript.state).toBe('ready');
    expect(new Set(again.note.segments.map((line: any) => line.partId)).size).toBe(2);
  });

  it('offers an interrupted recording again and recovers it into the same note', async () => {
    const before = setup();
    const { note } = await record(before.service, 120);
    await before.service.suspend();
    const { service, store } = setup();
    await store.recoverInterrupted();
    const [item] = await service.pending();
    expect(item).toMatchObject({ noteId: note.id, title: note.title, seconds: 120, damaged: false });
    const { note: recovered } = await service.recover(item.id);
    expect(recovered.parts).toMatchObject([{ status: 'recovered', end: 120 }]);
    expect(recovered.parts[0].gaps.at(-1).reason).toBe('Recording was interrupted here');
    expect(await service.pending()).toEqual([]);
  });

  it('removes a new note again when recording cannot start', async () => {
    const { service, store } = setup();
    await record(service, 10);
    await expect(service.start({ mimeType: 'audio/webm', inputs: {} })).rejects.toThrow('already being recorded');
    expect(await store.all()).toHaveLength(1);
  });
});

describe('deleting meeting audio', () => {
  async function twoParts(options: Parameters<typeof setup>[0] = {}) {
    const context = setup(options);
    const one = await record(context.service, 60);
    await context.service.finish(one.recordingId, { seconds: 60 });
    const two = await record(context.service, 30, { noteId: one.note.id });
    await context.service.finish(two.recordingId, { seconds: 30 });
    return { ...context, id: one.note.id as string };
  }
  const files = () => fs.readdirSync(path.join(dir, 'recordings'));

  it('deletes every part after a complete transcript', async () => {
    const { service, id } = await twoParts({ settings: { meetingAudioRule: 'after-transcript' } });
    expect(files()).toHaveLength(2);
    const { note, message } = await service.process(id, { providerId: '' });
    expect(files()).toEqual([]);
    expect(note).toMatchObject({ audioDeleted: true, recordingPath: '', stages: { deletion: { state: 'ready' } } });
    expect(message).toContain('The audio was deleted, as you chose.');
  });

  it('keeps the audio when notes were required and the recap failed or no AI is set', async () => {
    const { service, id } = await twoParts({ settings: { meetingAudioRule: 'after-notes' }, ai: { summarize: vi.fn(async () => { throw new Error('offline'); }) } });
    const failed = await service.process(id, { providerId: 'p' });
    expect(files()).toHaveLength(2);
    expect(failed.note.stages.deletion).toMatchObject({ state: 'skipped', message: expect.stringContaining('kept') });
    await service.process(id, { providerId: '' });
    expect(files()).toHaveLength(2);
  });

  it('shows a deletion that failed and tries it again later', async () => {
    let locked = true;
    const { service, store, id } = await twoParts({ settings: { meetingAudioRule: 'after-transcript' }, io: { unlink: async (file: string) => { if (locked) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return fs.promises.unlink(file); } } });
    const { note, message, ok } = await service.process(id, { providerId: '' });
    expect(ok).toBe(false);
    expect(message).toContain('could not be deleted');
    expect(note.stages.deletion).toMatchObject({ state: 'failed', message: expect.stringContaining('2 audio files') });
    await expect(service.remove(id)).rejects.toThrow('The note was not deleted');
    locked = false;
    expect(await service.enforceDeadline()).toBe(1);
    expect(files()).toEqual([]);
    expect((await store.get(id)).stages.deletion.state).toBe('ready');
  });

  it('keeps a privacy deadline even when the AI never worked', async () => {
    const { service, store, settings, id } = await twoParts({ settings: { meetingAudioDays: 7 } });
    expect(await service.enforceDeadline()).toBe(0);
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'meeting-notes.json'), 'utf8'));
    raw.notes[0].createdAt = '2020-01-01T00:00:00.000Z';
    fs.writeFileSync(path.join(dir, 'meeting-notes.json'), JSON.stringify(raw));
    const next = setup({ settings });
    expect(await next.service.enforceDeadline()).toBe(1);
    expect(files()).toEqual([]);
    expect((await next.store.get(id)).parts.every((part: any) => part.status === 'deleted' && !part.path)).toBe(true);
    void store;
  });

  it('deleting a note removes its files, an unfinished recording and its search text', async () => {
    const { service, store, id } = await twoParts();
    await service.process(id, { providerId: '' });
    const open = await record(service, 20, { noteId: id });
    await expect(service.remove(id)).rejects.toThrow('Stop recording');
    await service.suspend();
    expect(await service.remove(id)).toEqual({ deleted: true });
    expect(files()).toEqual([]);
    expect(fs.existsSync(path.join(dir, 'meeting-journal', open.recordingId))).toBe(false);
    expect(await store.all()).toEqual([]);
  });

  it('never deletes a file outside its own recordings folder', async () => {
    const { service, store } = setup();
    const outside = path.join(dir, 'my-song.mp3');
    fs.writeFileSync(outside, 'music');
    const note = await store.create('Imported');
    await store.addPart(note.id, { path: outside, duration: 5, source: 'import', status: 'ready' });
    await service.deleteAudio(note.id);
    expect(fs.existsSync(outside)).toBe(true);
  });
});

describe('what the window may ask for', () => {
  function connect(options: Parameters<typeof setup>[0] = {}) {
    const context = setup(options);
    const handlers = new Map<string, any>();
    const saved: string[] = [];
    const dialog = { showSaveDialog: vi.fn(async (_w: unknown, request: any) => { const filePath = path.join(dir, path.basename(request.defaultPath)); saved.push(filePath); return { canceled: false, filePath }; }), showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] })) };
    registerMeetingIpc({ handle: (channel: string, handler: any) => handlers.set(channel, handler), trusted: (event: any) => event.trusted === true, service: context.service, store: context.store, ai: context.ai, index: createPassageIndex(), recordingsDir: () => context.recordingsDir, documentsDir: () => dir, dialog, window: () => null, io: fs.promises, languages: new Set(['auto', 'en']) });
    const call = (channel: string, ...args: unknown[]) => handlers.get(channel)({ trusted: true }, ...args);
    return { ...context, handlers, call, saved, dialog };
  }

  it('refuses every channel to a page that is not the app window', async () => {
    const { handlers } = connect();
    expect(handlers.size).toBeGreaterThan(20);
    for (const [channel, handler] of handlers) await expect(handler({ trusted: false }, {}), channel).rejects.toThrow('Invalid');
  });

  it('refuses attempts to set audio paths, transcripts or stages directly', async () => {
    const { call } = connect();
    const note = await call('meeting-notes:create', 'Plan');
    for (const patch of [{ recordingPath: 'C:/Windows/win.ini' }, { parts: [] }, { stages: {} }, { transcript: 'x' }]) await expect(call('meeting-notes:update', { id: note.id, patch })).rejects.toThrow('Invalid');
    expect((await call('meeting-notes:update', { id: note.id, patch: { thoughts: 'Mine' } })).thoughts).toBe('Mine');
    await expect(call('meeting:process', { id: note.id, language: 'xx' })).rejects.toThrow('Invalid');
    await expect(call('meeting:append', { recordingId: 'r', sequence: 1, bytes: 'text', seconds: 1 })).rejects.toThrow('Invalid');
  });

  it('opens the right recording for a moment, and says when it is not there', async () => {
    const { call, service, store } = connect();
    const one = await record(service, 1200);
    await service.finish(one.recordingId, { seconds: 1200 });
    const two = await record(service, 300, { noteId: one.note.id });
    await service.finish(two.recordingId, { seconds: 300 });
    const id = one.note.id;
    const parts = (await store.get(id)).parts;
    expect(await call('meeting:audio', { id, at: 1320 })).toMatchObject({ available: true, partId: parts[1].id, local: 120, extension: 'webm' });
    expect(await call('meeting:audio', { id, at: 180 })).toMatchObject({ available: true, partId: parts[0].id, local: 180 });
    fs.unlinkSync(parts[0].path);
    expect(await call('meeting:audio', { id, at: 180 })).toMatchObject({ available: false, reason: 'The audio file is missing from this computer.' });
    await store.updatePart(id, parts[1].id, { path: path.join(dir, 'meeting-notes.json') });
    await expect(call('meeting:audio', { id, at: 1320 })).rejects.toThrow();
  });

  it('shares a summary without private parts and saves a full archive separately', async () => {
    const { call, store, saved } = connect();
    const note = await store.create('Launch: plan?');
    await store.update(note.id, { thoughts: 'I doubt the budget' });
    await store.setSummary(note.id, 'We launch Friday.', 'concise', { revision: 0 });
    const preview = await call('meeting-notes:share-preview', { id: note.id, include: {} });
    expect(preview.text).toContain('We launch Friday.');
    expect(preview.text).not.toContain('I doubt the budget');
    await call('meeting-notes:export', { id: note.id, format: 'share', include: {} });
    await call('meeting-notes:export', { id: note.id, format: 'archive' });
    expect(fs.readFileSync(saved[1], 'utf8')).toContain('I doubt the budget');
    await expect(call('meeting-notes:export', { id: note.id, format: 'exe' })).rejects.toThrow('Invalid');
    await expect(call('meeting-notes:share-preview', { id: note.id, include: { everything: true } })).rejects.toThrow('Invalid');
  });

  it('does not save an answer that had no evidence', async () => {
    const { call, store } = connect();
    const note = await store.create('Budget');
    expect(await call('meeting-notes:ask', { id: note.id, providerId: 'p', question: 'What about pricing?' })).toMatchObject({ noEvidence: true });
    expect((await store.get(note.id)).chat).toEqual([]);
  });
});
