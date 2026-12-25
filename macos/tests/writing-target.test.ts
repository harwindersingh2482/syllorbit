// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { compareTargets, createLook, createWritingTarget } = require('../electron/writing-target.cjs');
const { createTextInserter } = require('../electron/text-inserter.cjs');
const { createLocalGuard } = require('../electron/local-only.cjs');
const { createMeetingNotesAI } = require('../electron/meeting-notes-ai.cjs');
const { createRewriteService } = require('../electron/rewrite-service.cjs');
const { createCloudTranscriber } = require('../electron/cloud-transcription.cjs');

const field = (extra = {}) => ({ process: 'notepad', title: 'a.txt - Notepad', windowId: '10', fieldId: '42.1', field: 'editable', inspected: true, ...extra });

function setup(places: unknown[]) {
  const queue = places.slice();
  const pasted: string[] = [];
  const onDraft = vi.fn();
  const look = vi.fn(async () => (queue.length > 1 ? queue.shift() : queue[0]));
  const insert = async (text: string, check: () => Promise<void>) => { await check(); pasted.push(text); return { inserted: true }; };
  return { target: createWritingTarget({ look, insert, onDraft, wait: async () => undefined }), pasted, onDraft, look };
}

describe('dictation returns to the field where it started', () => {
  it('pastes when the field is the same, even after its window title changed', async () => {
    const { target, pasted } = setup([field(), field({ title: '*a.txt - Notepad' })]);
    void target.begin();
    expect(await target.deliver('hello')).toEqual({ inserted: true, app: 'Notepad' });
    expect(pasted).toEqual(['hello']);
    expect(target.draft()).toBeNull();
  });

  it.each([
    ['another app', field({ process: 'slack', windowId: '11', fieldId: '9' }), 'changed'],
    ['another window of the same app', field({ windowId: '11' }), 'changed'],
    ['another field in the same window', field({ fieldId: '42.2' }), 'changed'],
    ['a field that can no longer be read', field({ fieldId: '', field: 'unknown' }), 'unsure'],
    ['nothing that can be identified', null, 'unsure'],
    ['the same field, now read-only', field({ field: 'readonly' }), 'readonly'],
    ['a window running as administrator', field({ elevated: true }), 'elevated'],
  ])('keeps a draft and pastes nothing into %s', async (_name, now, reason) => {
    const { target, pasted, onDraft } = setup([field(), now]);
    await target.begin();
    expect(await target.deliver('private words')).toMatchObject({ inserted: false, draft: true, reason });
    expect(pasted).toEqual([]);
    expect(onDraft).toHaveBeenCalledTimes(1);
    expect(target.draft()).toMatchObject({ text: 'private words', reason });
  });

  it('never pastes the draft by itself when the user returns, only when asked', async () => {
    const elsewhere = field({ process: 'slack', windowId: '11', fieldId: '9' });
    const { target, pasted, look } = setup([field(), elsewhere, field()]);
    await target.begin();
    await target.deliver('words');
    await look();
    expect(pasted).toEqual([]);
    expect(await target.pasteDraft()).toEqual({ inserted: true, app: 'Notepad' });
    expect(pasted).toEqual(['words']);
    expect(target.draft()).toBeNull();
    expect(await target.pasteDraft()).toEqual({ inserted: false });
    expect(pasted).toEqual(['words']);
  });

  it('forgets a dismissed draft completely', async () => {
    const { target } = setup([field(), null]);
    await target.begin();
    await target.deliver('words');
    expect(target.clearDraft()).toBe(true);
    expect(target.draft()).toBeNull();
  });

  it('asks a slow app twice before deciding what the starting field was', async () => {
    const { target, pasted } = setup([field({ field: 'readonly', fieldId: '1' }), field(), field()]);
    void target.begin();
    expect(await target.deliver('hi')).toEqual({ inserted: true, app: 'Notepad' });
    expect(pasted).toEqual(['hi']);
  });

  it('works in apps that describe no fields, as long as the window is the same', () => {
    const plain = field({ fieldId: '', field: 'unknown' });
    expect(compareTargets(plain, { ...plain })).toBe('same');
    expect(compareTargets(plain, { ...plain, title: 'b.txt' })).toBe('unsure');
    expect(compareTargets({ own: true, windowId: '1' }, { own: true, windowId: '1' })).toBe('same');
    expect(compareTargets({ own: true, windowId: '1' }, field())).toBe('changed');
  });

  it('does not trust its own window to be in front when another program is', async () => {
    let front = 'notes'; let fieldId = 'a';
    const look = createLook({ ownWindow: () => ({ id: 1 }), frontProcess: async () => front, ownProcess: 'syllorbit', elsewhere: async () => ({ ...field(), fieldId }) });
    const typed: string[] = [];
    const target = createWritingTarget({ look, insert: async (text: string, verify: () => Promise<void>) => { await verify(); typed.push(text); return { inserted: true }; }, wait: async () => undefined });
    await target.begin(); fieldId = 'b';
    expect(await target.deliver('see you at five')).toMatchObject({ inserted: false, reason: 'changed' });
    front = 'syllorbit'; await target.begin();
    expect(await target.deliver('see you at six')).toMatchObject({ inserted: true, app: 'Syllorbit' });
    expect(typed).toEqual(['see you at six']);
  });

  it('keeps words out of a password field until Paste is pressed there', async () => {
    const typed: string[] = [];
    const secret = { ...field(), field: 'sensitive' };
    const target = createWritingTarget({ look: async () => secret, insert: async (text: string, verify: () => Promise<void>) => { await verify(); typed.push(text); return { inserted: true }; }, wait: async () => undefined });
    await target.begin();
    expect(await target.deliver('see you at five')).toMatchObject({ inserted: false, reason: 'secret' });
    expect(typed).toEqual([]);
    expect(await target.pasteDraft()).toMatchObject({ inserted: true });
    expect(typed).toEqual(['see you at five']);
  });

  it('turns a failed paste into a draft instead of losing the words', async () => {
    const target = createWritingTarget({ look: async () => field(), insert: async () => { throw new Error('SendInput failed'); }, wait: async () => undefined });
    await target.begin();
    expect(await target.deliver('words')).toMatchObject({ inserted: false, reason: 'failed' });
    expect(target.draft().text).toBe('words');
  });

  it('keeps something newer that was copied while the paste settled', async () => {
    let held = 'old copy';
    const clipboard = { availableFormats: () => ['text/plain'], readText: () => held, writeText: (text: string) => { held = text; }, clear: () => { held = ''; }, write: ({ text }: { text: string }) => { held = text; } };
    const insert = createTextInserter({ clipboard, sendPaste: async () => undefined, wait: async () => { held = 'copied just now'; } });
    await insert.insert('spoken');
    expect(held).toBe('copied just now');
    const usual = createTextInserter({ clipboard, sendPaste: async () => undefined, wait: async () => undefined });
    held = 'old copy';
    await usual.insert('spoken');
    expect(held).toBe('old copy');
  });
});

describe('keep everything local', () => {
  const rows = [{ id: 'cloud', name: 'Cloud', provider: 'groq', baseUrl: 'https://api.example.test/v1', model: 'm' }, { id: 'home', name: 'Ollama', provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1', model: 'm' }];
  const vault = { list: async () => rows, getSecret: async () => 'key' };
  const reply = () => vi.fn(async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => ({ text: 'x', choices: [{ message: { content: 'ok' } }] }) }));
  const note = { id: 'n', title: 'Call', transcript: '[00:01] We launch Friday.', thoughts: '', summary: '', createdAt: '2026-12-20T10:00:00Z' };

  it('sends nothing from any feature, even to a service chosen by name', async () => {
    const fetcher = reply();
    const guard = createLocalGuard({ enabled: async () => true, fetcher });
    const providers = guard.guardProviders(vault);
    const settings = guard.guardSettings({ get: async () => ({ keepEverythingLocal: true, transcriptionEngine: 'cloud', transcriptionProviderId: 'cloud', aiProviderId: 'cloud' }) }, vault);
    expect(await settings.get()).toMatchObject({ transcriptionEngine: 'local', aiProviderId: '' });
    expect((await providers.list()).map((row: { id: string }) => row.id)).toEqual(['home']);
    const notes = createMeetingNotesAI({ providers, fetcher: guard.fetch });
    await expect(notes.summarize('cloud', note, 'concise')).rejects.toThrow();
    await expect(createRewriteService({ providers, settings, fetcher: guard.fetch }).rewrite('cloud', 'private', 'clean', {})).rejects.toThrow();
    await expect(createCloudTranscriber({ providers, fetcher: guard.fetch, readFile: async () => Buffer.from('x'), stat: async () => ({ size: 10 }) }).transcribe('cloud', 'C:/a.webm', { language: 'en', vocabulary: [] })).rejects.toThrow();
    await expect(guard.fetch('https://api.example.test/v1/chat', {})).rejects.toMatchObject({ code: 'local-only' });
    await expect(providers.getSecret('cloud')).rejects.toMatchObject({ code: 'local-only' });
    expect(fetcher).not.toHaveBeenCalled();
    expect(await notes.summarize('home', note, 'concise')).toMatchObject({ text: 'ok' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('blocks when the setting cannot be read, and changes nothing while it is off', async () => {
    const fetcher = reply();
    await expect(createLocalGuard({ enabled: async () => { throw new Error('unreadable'); }, fetcher }).fetch('https://a.test')).rejects.toMatchObject({ code: 'local-only' });
    const off = createLocalGuard({ enabled: async () => false, fetcher });
    await off.fetch('https://a.test');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect((await off.guardProviders(vault).list())).toHaveLength(2);
  });
});
