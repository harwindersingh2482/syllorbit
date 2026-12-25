import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const require = createRequire(import.meta.url);
const transfer = require('../electron/data-transfer.cjs');
const { createSettingsStore } = require('../electron/settings-store.cjs');

let dir: string;
const file = (name: string) => path.join(dir, name);
const settingsStore = () => createSettingsStore(file('settings.json'), fs.promises);
const service = () => transfer.createDataTransfer({ userDataDir: dir, settings: settingsStore(), io: fs.promises, appVersion: '1.0.0', now: () => new Date('2026-12-09T10:00:00Z') });

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'syllorbit-transfer-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

async function seed() {
  await settingsStore().update({ vocabulary: ['Harvionyx', 'Kubernetes'], snippets: [{ trigger: 'my email', expansion: 'me@example.com' }], replacements: [{ from: 'harvey onyx', to: 'Harvionyx' }], personalInstructions: 'Be brief.', language: 'en', aiProviderId: 'p1', transcriptionEngine: 'local' });
  fs.writeFileSync(file('history.json'), JSON.stringify([{ id: 'h1', createdAt: '2026-01-01T00:00:00.000Z', text: 'first note', recordingName: 'recording-1.webm' }]));
  fs.writeFileSync(file('meeting-notes.json'), JSON.stringify([{ id: 'm1', title: 'Standup', transcript: 'hello', recordingPath: 'C:\\x\\recordings\\m1.webm' }]));
  fs.writeFileSync(file('scratchpad.json'), JSON.stringify([{ id: 's1', text: 'idea', updatedAt: '2026-01-01' }]));
  fs.writeFileSync(file('providers.json'), JSON.stringify([{ id: 'p1', name: 'Groq', encryptedKey: 'TOPSECRETCIPHERTEXT' }]));
}

describe('Syllorbit backup', () => {
  it('exports user data to one compressed file without credentials or audio', async () => {
    await seed();
    const out = file('my.syllorbit-backup');
    const result = await service().exportBackup(out);
    expect(result.counts).toMatchObject({ dictionary: 2, replacements: 1, snippets: 1, history: 1, meetingNotes: 1, scratchpad: 1 });
    const raw = zlib.gunzipSync(fs.readFileSync(out)).toString('utf8');
    expect(raw).not.toContain('TOPSECRETCIPHERTEXT');
    expect(raw).not.toContain('encryptedKey');
    const backup = JSON.parse(raw);
    expect(backup).toMatchObject({ format: 'syllorbit-backup', formatVersion: 1, appVersion: '1.0.0', includesCredentials: false, includesAudio: false });
    expect(backup.data.preferences.aiProviderId).toBeUndefined();
    expect(backup.data.meetingNotes[0].recordingPath).toBe('');
  });

  it('restores a backup into a fresh profile and reports what was added', async () => {
    await seed();
    const out = file('my.syllorbit-backup');
    await service().exportBackup(out);
    const bytes = fs.readFileSync(out);
    fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir);
    fs.writeFileSync(file('b.syllorbit-backup'), bytes);
    const preview = await service().preview({ kind: 'file', path: file('b.syllorbit-backup') });
    expect(preview.source).toBe('Syllorbit backup');
    expect(preview.categories.find((c: { id: string }) => c.id === 'dictionary')).toMatchObject({ total: 2, added: 2, duplicates: 0 });
    const applied = await service().apply(preview.token, preview.categories.map((c: { id: string }) => c.id));
    expect(applied.added).toMatchObject({ dictionary: 2, replacements: 1, snippets: 1, history: 1, meetingNotes: 1, scratchpad: 1 });
    const settings = await settingsStore().get();
    expect(settings.vocabulary).toEqual(['Harvionyx', 'Kubernetes']);
    expect(settings.personalInstructions).toBe('Be brief.');
    expect(settings.language).toBe('en');
    expect(settings.aiProviderId).toBe('');
    expect(JSON.parse(fs.readFileSync(file('history.json'), 'utf8'))[0]).toMatchObject({ id: 'h1', text: 'first note', recordingName: '' });
  });

  it('detects duplicates and merges without replacing what the user already has', async () => {
    await seed();
    const out = file('my.syllorbit-backup');
    await service().exportBackup(out);
    await settingsStore().update({ vocabulary: ['harvionyx', 'Zeta'], snippets: [{ trigger: 'My Email', expansion: 'kept@example.com' }] });
    const preview = await service().preview({ kind: 'file', path: out });
    expect(preview.categories.find((c: { id: string }) => c.id === 'dictionary')).toMatchObject({ total: 2, added: 1, duplicates: 1 });
    expect(preview.categories.find((c: { id: string }) => c.id === 'history')).toMatchObject({ added: 0, duplicates: 1 });
    await service().apply(preview.token, ['dictionary', 'snippets', 'history']);
    const settings = await settingsStore().get();
    expect(settings.vocabulary).toEqual(['harvionyx', 'Zeta', 'Kubernetes']);
    expect(settings.snippets).toEqual([{ trigger: 'My Email', expansion: 'kept@example.com' }]);
    expect(JSON.parse(fs.readFileSync(file('history.json'), 'utf8'))).toHaveLength(1);
  });

  it('imports only the categories the user selected', async () => {
    await seed();
    const out = file('my.syllorbit-backup');
    await service().exportBackup(out);
    fs.rmSync(file('settings.json')); fs.rmSync(file('history.json'));
    const preview = await service().preview({ kind: 'file', path: out });
    await service().apply(preview.token, ['snippets']);
    const settings = await settingsStore().get();
    expect(settings.snippets).toHaveLength(1);
    expect(settings.vocabulary).toEqual([]);
    expect(fs.existsSync(file('history.json'))).toBe(false);
  });

  it('rolls everything back when an import fails part-way, and can undo a finished import', async () => {
    await seed();
    const out = file('my.syllorbit-backup');
    await service().exportBackup(out);
    await settingsStore().update({ vocabulary: ['Only'] });
    fs.writeFileSync(file('history.json'), '[]');
    fs.writeFileSync(file('meeting-notes.json'), '[]');
    const before = { settings: fs.readFileSync(file('settings.json'), 'utf8'), history: fs.readFileSync(file('history.json'), 'utf8') };
    const failing = { ...fs.promises, writeFile: async (name: string, ...rest: unknown[]) => { if (String(name).includes('meeting-notes.json')) throw new Error('disk full'); return (fs.promises.writeFile as (...a: unknown[]) => Promise<void>)(name, ...rest); } };
    const broken = transfer.createDataTransfer({ userDataDir: dir, settings: createSettingsStore(file('settings.json'), fs.promises), io: failing, appVersion: '1.0.0' });
    const preview = await broken.preview({ kind: 'file', path: out });
    await expect(broken.apply(preview.token, preview.categories.map((c: { id: string }) => c.id))).rejects.toThrow(/disk full/);
    expect(fs.readFileSync(file('settings.json'), 'utf8')).toBe(before.settings);
    expect(fs.readFileSync(file('history.json'), 'utf8')).toBe(before.history);

    const good = service();
    const again = await good.preview({ kind: 'file', path: out });
    await good.apply(again.token, ['dictionary', 'history']);
    expect((await settingsStore().get()).vocabulary).toContain('Kubernetes');
    expect(await good.undoLastImport()).toBe(true);
    expect(fs.readFileSync(file('settings.json'), 'utf8')).toBe(before.settings);
    expect(fs.readFileSync(file('history.json'), 'utf8')).toBe(before.history);
    expect(await good.undoLastImport()).toBe(false);
  });

  it('rejects files that are not Syllorbit backups, are malformed, or expand beyond the size limit', async () => {
    fs.writeFileSync(file('a.syllorbit-backup'), 'not gzip');
    await expect(service().preview({ kind: 'file', path: file('a.syllorbit-backup') })).rejects.toThrow(/not a valid Syllorbit backup/i);
    fs.writeFileSync(file('b.syllorbit-backup'), zlib.gzipSync(JSON.stringify({ format: 'other', data: {} })));
    await expect(service().preview({ kind: 'file', path: file('b.syllorbit-backup') })).rejects.toThrow(/not a valid Syllorbit backup/i);
    fs.writeFileSync(file('c.syllorbit-backup'), zlib.gzipSync(JSON.stringify({ format: 'syllorbit-backup', formatVersion: 99, data: {} })));
    await expect(service().preview({ kind: 'file', path: file('c.syllorbit-backup') })).rejects.toThrow(/newer version/i);
    expect(() => transfer.decodeBackup(zlib.gzipSync(Buffer.alloc(4 * 1024 * 1024, 32)), { maxBytes: 1024 * 1024 })).toThrow(/too large|not a valid/i);
  });

  it('never imports commands, provider keys or paths from a hand-edited backup', async () => {
    const evil = { format: 'syllorbit-backup', formatVersion: 1, data: {
      dictionary: { vocabulary: ['Good', 42, 'x'.repeat(500)] },
      snippets: [{ trigger: 'ok', expansion: 'fine' }, { trigger: '', expansion: 'bad' }],
      preferences: { language: 'en', aiProviderId: 'evil', transcriptionEngine: 'cloud', launchAtLogin: true, contextToAI: true },
      customActions: [{ name: 'run', command: 'calc.exe' }], providers: [{ id: 'p', apiKey: 'sk-x' }],
      history: [{ id: '../../x', text: 'kept text', recordingName: '..\\..\\evil.exe' }, { id: 'no-text' }],
      meetingNotes: [{ id: 'm', title: 'T', recordingPath: 'C:\\Windows\\system32\\x' }] } };
    fs.writeFileSync(file('e.syllorbit-backup'), zlib.gzipSync(JSON.stringify(evil)));
    const preview = await service().preview({ kind: 'file', path: file('e.syllorbit-backup') });
    expect(preview.categories.map((c: { id: string }) => c.id)).not.toContain('customActions');
    await service().apply(preview.token, preview.categories.map((c: { id: string }) => c.id));
    const settings = await settingsStore().get();
    expect(settings).toMatchObject({ vocabulary: ['Good'], aiProviderId: '', transcriptionEngine: 'local', launchAtLogin: false, contextToAI: (await createSettingsStore(file('none.json'), fs.promises).get()).contextToAI });
    expect(settings.snippets).toEqual([{ trigger: 'ok', expansion: 'fine' }]);
    const history = JSON.parse(fs.readFileSync(file('history.json'), 'utf8'));
    expect(history).toHaveLength(1);
    expect(history[0].recordingName).toBe('');
    expect(history[0].id).not.toContain('..');
    expect(JSON.parse(fs.readFileSync(file('meeting-notes.json'), 'utf8')).notes[0].recordingPath).toBe('');
    expect(fs.existsSync(file('custom-actions.json'))).toBe(false);
    expect(fs.existsSync(file('providers.json'))).toBe(false);
  });
});

describe('backups made with the 1.4 notes file', () => {
  const { createMeetingNotesStore, decodeNotesFile } = require('../electron/meeting-notes-store.cjs');
  const saved = () => decodeNotesFile(fs.readFileSync(file('meeting-notes.json'), 'utf8'));

  it('carries corrected lines, names, decisions and every one of 501 notes, and restores them', async () => {
    const store = createMeetingNotesStore(file('meeting-notes.json'), fs.promises);
    const note = await store.create('Launch');
    await store.addPart(note.id, { id: 'part-1', path: path.join(dir, 'recordings', 'a.webm'), duration: 60 });
    await store.setPartTranscript(note.id, 'part-1', { segments: [{ start: 1, end: 4, text: 'We launch on Friday.', speaker: 'Computer' }], text: 'We launch on Friday.' });
    await store.editTranscript(note.id, { type: 'rename', label: 'Computer', name: 'Mira' });
    const line = (await store.get(note.id)).segments[0];
    await store.setClaims(note.id, { claims: [{ kind: 'decision', text: 'Launch on Friday', status: 'confirmed', segmentIds: [line.id] }], actions: [{ text: 'Send brief', owner: 'Mira', segmentIds: [line.id] }] });
    const state = saved();
    for (let i = 0; i < 500; i += 1) state.notes.push({ ...state.notes[0], id: `n${i}`, title: `Note ${i}` });
    const { encodeNotesFile } = require('../electron/meeting-notes-store.cjs');
    fs.writeFileSync(file('meeting-notes.json'), encodeNotesFile({ notes: state.notes, unreadable: [{ odd: 'row' }] }));
    const out = file('all.syllorbit-backup');
    expect((await service().exportBackup(out)).counts.meetingNotes).toBe(501);
    fs.writeFileSync(file('meeting-notes.json'), encodeNotesFile({ notes: [], unreadable: [{ odd: 'row' }] }));
    const preview = await service().preview({ kind: 'file', path: out });
    expect((await service().apply(preview.token, ['meetingNotes'])).added.meetingNotes).toBe(501);
    const restored = saved();
    expect(restored.notes).toHaveLength(501);
    expect(restored.unreadable).toEqual([{ odd: 'row' }]);
    const back = restored.notes.find((row: { id: string }) => row.id === note.id);
    expect(back).toMatchObject({ transcript: '[00:01] Mira: We launch on Friday.', recordingPath: '', speakers: { Computer: 'Mira' }, claims: [{ text: 'Launch on Friday', segmentIds: [line.id] }], actions: [{ text: 'Send brief', owner: 'Mira' }], parts: [{ status: 'deleted', path: '', start: 0, end: 60 }] });
  });

  it('refuses to import over a notes file it cannot read', async () => {
    await seed();
    const out = file('my.syllorbit-backup');
    await service().exportBackup(out);
    const newer = JSON.stringify({ format: 'syllorbit-meeting-notes', version: 99, notes: [] });
    fs.writeFileSync(file('meeting-notes.json'), newer);
    await expect(service().preview({ kind: 'file', path: out })).rejects.toThrow(/newer version/);
    expect(fs.readFileSync(file('meeting-notes.json'), 'utf8')).toBe(newer);
  });

  it('keeps more than 1,000 history rows through export and import', async () => {
    await seed();
    fs.writeFileSync(file('history.json'), JSON.stringify(Array.from({ length: 1500 }, (_, i) => ({ id: `h${i}`, createdAt: new Date(1e12 + i * 1000).toISOString(), text: `row ${i}` }))));
    const out = file('my.syllorbit-backup');
    expect((await service().exportBackup(out)).counts.history).toBe(1500);
    fs.writeFileSync(file('history.json'), JSON.stringify([{ id: 'mine', createdAt: '2026-01-01T00:00:00.000Z', text: 'mine' }]));
    const preview = await service().preview({ kind: 'file', path: out });
    await service().apply(preview.token, ['history']);
    expect(JSON.parse(fs.readFileSync(file('history.json'), 'utf8'))).toHaveLength(1501);
  });
});

describe('imports from other sources', () => {
  it('reads an earlier Harvionyx Flow data folder without copying its keys', async () => {
    const old = fs.mkdtempSync(path.join(os.tmpdir(), 'old-flow-'));
    fs.writeFileSync(path.join(old, 'settings.json'), JSON.stringify({ vocabulary: ['Legacy'], snippets: [{ trigger: 'sig', expansion: 'Regards' }], aiProviderId: 'p1' }));
    fs.writeFileSync(path.join(old, 'history.json'), JSON.stringify([{ id: 'old1', text: 'old words', createdAt: '2025-01-01T00:00:00Z' }]));
    fs.writeFileSync(path.join(old, 'providers.json'), JSON.stringify([{ id: 'p1', encryptedKey: 'CIPHER' }]));
    const preview = await service().preview({ kind: 'folder', path: old });
    expect(preview.source).toBe('Harvionyx Flow data folder');
    await service().apply(preview.token, preview.categories.map((c: { id: string }) => c.id));
    const settings = await settingsStore().get();
    expect(settings.vocabulary).toEqual(['Legacy']);
    expect(settings.aiProviderId).toBe('');
    expect(fs.existsSync(file('providers.json'))).toBe(false);
    expect(JSON.parse(fs.readFileSync(path.join(old, 'settings.json'), 'utf8')).vocabulary).toEqual(['Legacy']);
    fs.rmSync(old, { recursive: true, force: true });
    await expect(service().preview({ kind: 'folder', path: dir })).rejects.toThrow(/No Harvionyx Flow data/i);
  });

  it('imports dictionary words and corrections from CSV and plain text', async () => {
    fs.writeFileSync(file('words.csv'), '\uFEFFKubernetes\r\n"Acme, Inc."\r\nharvey onyx,Harvionyx\r\n"say ""hi""",hello\r\na,b,c\r\n\r\n');
    const preview = await service().preview({ kind: 'file', path: file('words.csv') });
    expect(preview.source).toBe('CSV word list');
    expect(preview.categories.find((c: { id: string }) => c.id === 'dictionary')).toMatchObject({ total: 2 });
    expect(preview.categories.find((c: { id: string }) => c.id === 'replacements')).toMatchObject({ total: 2 });
    expect(preview.skipped).toBe(1);
    await service().apply(preview.token, ['dictionary', 'replacements']);
    const settings = await settingsStore().get();
    expect(settings.vocabulary).toEqual(['Kubernetes', 'Acme, Inc.']);
    expect(settings.replacements).toEqual([{ from: 'harvey onyx', to: 'Harvionyx' }, { from: 'say "hi"', to: 'hello' }]);
    fs.writeFileSync(file('words.txt'), 'Alpha\n\n  Beta  \n');
    const text = await service().preview({ kind: 'file', path: file('words.txt') });
    expect(text.categories.find((c: { id: string }) => c.id === 'dictionary')).toMatchObject({ total: 2, added: 2 });
  });

  it('imports snippets from a JSON list of name/text or trigger/expansion pairs', async () => {
    fs.writeFileSync(file('snips.json'), JSON.stringify([{ name: 'addr', text: '1 Main St', extra: true }, { trigger: 'sig', expansion: 'Regards' }, { name: 5 }, 42]));
    const preview = await service().preview({ kind: 'file', path: file('snips.json') });
    expect(preview.source).toBe('JSON file');
    expect(preview.categories).toEqual([expect.objectContaining({ id: 'snippets', total: 2, added: 2 })]);
    await service().apply(preview.token, ['snippets']);
    expect((await settingsStore().get()).snippets).toEqual([{ trigger: 'addr', expansion: '1 Main St' }, { trigger: 'sig', expansion: 'Regards' }]);
  });

  it('refuses unsupported or oversized files and unknown tokens with a clear message', async () => {
    fs.writeFileSync(file('flow.sqlite'), 'SQLite format 3');
    await expect(service().preview({ kind: 'file', path: file('flow.sqlite') })).rejects.toThrow(/not supported/i);
    fs.writeFileSync(file('export.zip'), 'PK');
    await expect(service().preview({ kind: 'file', path: file('export.zip') })).rejects.toThrow(/not supported/i);
    fs.writeFileSync(file('big.csv'), Buffer.alloc(transfer.MAX_TEXT_IMPORT_BYTES + 1, 97));
    await expect(service().preview({ kind: 'file', path: file('big.csv') })).rejects.toThrow(/too large/i);
    fs.writeFileSync(file('empty.csv'), '\n\n');
    await expect(service().preview({ kind: 'file', path: file('empty.csv') })).rejects.toThrow(/nothing to import/i);
    await expect(service().apply('missing-token', ['dictionary'])).rejects.toThrow(/expired/i);
  });

  it('describes the available sources honestly, with Wispr Flow marked unsupported', () => {
    const sources = transfer.IMPORT_SOURCES;
    expect(sources.find((s: { id: string }) => s.id === 'wispr-flow')).toMatchObject({ supported: false });
    expect(sources.filter((s: { supported: boolean }) => s.supported).map((s: { id: string }) => s.id)).toEqual(['syllorbit-backup', 'harvionyx-flow', 'files']);
  });
});
