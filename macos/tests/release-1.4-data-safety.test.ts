import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

// Regressions for the 1.3.x defects that could lose or disclose user data.
const require = createRequire(import.meta.url);
const { createMeetingNotesStore, LIMITS } = require('../electron/meeting-notes-store.cjs');
const { createHistoryStore } = require('../electron/history-store.cjs');
const { createDictationPipeline } = require('../electron/dictation-pipeline.cjs');

function memoryFs(seed: Record<string, string> = {}) {
  const files = new Map<string, string>(Object.entries(seed));
  return {
    files,
    async readFile(file: string) { if (!files.has(file)) throw Object.assign(new Error('missing'), { code: 'ENOENT' }); return files.get(file)!; },
    async writeFile(file: string, value: string) { files.set(file, value); },
    async rename(from: string, to: string) { files.set(to, files.get(from)!); files.delete(from); },
    async copyFile(from: string, to: string) { if (!files.has(from)) throw Object.assign(new Error('missing'), { code: 'ENOENT' }); files.set(to, files.get(from)!); },
    async mkdir() {},
  };
}

function legacyNotes(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `legacy-${index + 1}`, title: `Note ${index + 1}`, createdAt: new Date(1_700_000_000_000 + index * 60_000).toISOString(), updatedAt: new Date(1_700_000_000_000 + index * 60_000).toISOString(),
    status: 'ready', durationSeconds: 60, recordingPath: '', model: 'base', language: 'en', transcript: `[00:00] Passage ${index + 1}`, thoughts: '', summary: '', summaryType: 'concise', chat: [],
  }));
}

describe('meeting notes are never evicted', () => {
  for (const count of [501, 5000]) {
    it(`keeps all ${count} notes through create, edit, restart and search`, async () => {
      const fs = memoryFs({ 'notes.json': JSON.stringify(legacyNotes(count - 1)) });
      const store = createMeetingNotesStore('notes.json', fs);
      await store.create('The newest note');
      await store.update('legacy-1', { thoughts: 'edited the oldest' });
      const reopened = createMeetingNotesStore('notes.json', fs);
      const all = await reopened.list();
      expect(all).toHaveLength(count);
      expect(all[0].title).toBe('The newest note');
      expect(all.at(-1)).toMatchObject({ id: 'legacy-1', thoughts: 'edited the oldest' });
      expect((await reopened.list('edited the oldest')).map((note: { id: string }) => note.id)).toEqual(['legacy-1']);
    });
  }

  it('accepts the transcript of a four-hour meeting and explains an over-long one', async () => {
    const store = createMeetingNotesStore('notes.json', memoryFs());
    const note = await store.create('Long workshop');
    const long = 'word '.repeat(80_000);
    expect((await store.update(note.id, { transcript: long })).transcript).toHaveLength(long.length);
    await expect(store.update(note.id, { transcript: 'x'.repeat(LIMITS.transcript + 1) })).rejects.toThrow(/transcript is too long/i);
    expect((await store.get(note.id)).transcript).toHaveLength(long.length);
  });

  it('keeps more than 200 marks and refuses the one past the limit instead of dropping the oldest', async () => {
    const store = createMeetingNotesStore('notes.json', memoryFs());
    const note = await store.create('Many marks');
    const marks = Array.from({ length: LIMITS.highlights }, (_, at) => ({ at, label: '' }));
    expect(LIMITS.highlights).toBeGreaterThan(200);
    expect((await store.update(note.id, { highlights: marks })).highlights).toHaveLength(LIMITS.highlights);
    await expect(store.update(note.id, { highlights: [...marks, { at: 1, label: '' }] })).rejects.toThrow(/highlight/i);
    expect((await store.get(note.id)).highlights[0].at).toBe(0);
  });

  it('keeps every saved question and answer', async () => {
    const store = createMeetingNotesStore('notes.json', memoryFs());
    const note = await store.create('Chatty');
    for (let index = 0; index < 105; index += 1) await store.appendChat(note.id, { question: `Q${index}`, answer: 'A' });
    expect((await store.get(note.id)).chat[0].question).toBe('Q0');
  });
});

describe('dictation history is never trimmed silently', () => {
  it('keeps entry 1 when entry 1,001 is added', async () => {
    const rows = Array.from({ length: 1000 }, (_, index) => ({ id: `h${index + 1}`, text: `entry ${index + 1}`, createdAt: new Date().toISOString() }));
    const store = createHistoryStore('history.json', memoryFs({ 'history.json': JSON.stringify(rows) }));
    await store.append({ text: 'one more' });
    const all = await store.list();
    expect(all).toHaveLength(1001);
    expect(all.at(-1).id).toBe('h1');
  });
});

describe('words on screen stay on this PC', () => {
  const request = { id: 'r1', recordingPath: 'C:\\rec\\one.webm', model: 'small', language: 'en', vocabulary: ['Harvionyx'], durationSeconds: 3 };
  const screen = { text: 'Project Kestrelwing owner Zorblatt' };

  function setup(preferences: Record<string, unknown>, cloudTranscribe: (...args: any[]) => Promise<unknown>, extra: Record<string, unknown> = {}) {
    const cloud = { transcribe: vi.fn(cloudTranscribe) };
    const localTranscribe = vi.fn(async () => ({ text: 'Ask Zorblat about Kestrelwing', language: 'en', languageProbability: 1, segments: [] }));
    const pipeline = createDictationPipeline({ settings: { get: async () => ({ transcriptionEngine: 'cloud', transcriptionProviderId: 'p1', vocabulary: ['Harvionyx'], ...preferences }) }, localTranscribe, cloud, takeScreenContext: () => screen, ...extra });
    return { pipeline, cloud, localTranscribe };
  }

  it('never puts screen-derived names in a cloud speech request', async () => {
    const { pipeline, cloud } = setup({ contextAwareness: true }, async () => ({ text: 'hello there', language: 'en', languageProbability: 1, segments: [], engine: 'cloud' }));
    await pipeline.process(request);
    const sent = JSON.stringify(cloud.transcribe.mock.calls[0][2]);
    expect(sent).toContain('Harvionyx');
    expect(sent).not.toMatch(/Kestrelwing|Zorblatt/);
  });

  it('still gives the screen names to the local model when the cloud request fails', async () => {
    const { pipeline, localTranscribe } = setup({ contextAwareness: true }, async () => { throw new Error('offline'); });
    await pipeline.process(request);
    expect(JSON.stringify((localTranscribe.mock.calls as any)[0][0].vocabulary)).toMatch(/Kestrelwing/);
  });

  it('does not let a spelling copied from the screen reach the AI editor without consent', async () => {
    const heard = async () => ({ text: 'Ask Zorblat about the plan', language: 'en', languageProbability: 1, segments: [], engine: 'cloud' });
    const rewrite = vi.fn(async (_id: string, text: string) => ({ text }));
    const { pipeline } = setup({ contextAwareness: true, formatting: 'clean', aiProviderId: 'p1' }, heard, { rewrite });
    const result = await pipeline.process(request);
    expect(JSON.stringify(rewrite.mock.calls)).not.toMatch(/Zorblatt|Kestrelwing/);
    // The local correction still reaches the user.
    expect(result.text).toContain('Zorblatt');
  });
});

describe('meeting corrections reach the timed transcript', () => {
  it('corrects each segment that is displayed, not only the plain text', async () => {
    const localTranscribe = vi.fn(async () => ({ text: 'Harvey onyx launches Friday. We use N eight N.', language: 'en', languageProbability: 1, segments: [{ start: 0, end: 2, text: 'Harvey onyx launches Friday.' }, { start: 2, end: 4, text: 'We met Harvey onyx today.' }] }));
    const pipeline = createDictationPipeline({ settings: { get: async () => ({ vocabulary: ['Harvionyx'] }) }, localTranscribe });
    const result = await pipeline.process({ id: 'm1', purpose: 'meeting', recordingPath: 'C:\\rec\\m.webm', model: 'small', language: 'en', vocabulary: ['Harvionyx'] });
    expect(result.segments.map((segment: { text: string }) => segment.text)).toEqual(['Harvionyx launches Friday.', 'We met Harvionyx today.']);
    expect(result.segments[0]).toMatchObject({ start: 0, end: 2, rawText: 'Harvey onyx launches Friday.' });
    expect(result.rawText).toContain('Harvey onyx');
  });
});

describe('meeting corrections across a segment boundary', () => {
  const run = async (segments: { start: number; end: number; text: string }[]) => {
    const pipeline = createDictationPipeline({ settings: { get: async () => ({ vocabulary: ['Harvionyx'] }) }, localTranscribe: async () => ({ text: segments.map(item => item.text).join(' '), language: 'en', languageProbability: 1, segments }) });
    return pipeline.process({ id: 'm1', purpose: 'meeting', recordingPath: 'C:\\rec\\m.webm', model: 'small', language: 'en', vocabulary: [] });
  };

  it('joins a name split over two segments once', async () => {
    const result = await run([{ start: 0, end: 2, text: 'We spoke to Harvey' }, { start: 2, end: 4, text: 'onyx about the launch.' }]);
    expect(result.segments.map((segment: { text: string }) => segment.text)).toEqual(['We spoke to Harvionyx', 'about the launch.']);
    expect(result.text).toBe('We spoke to Harvionyx about the launch.');
  });

  it('keeps correcting past the twentieth mention in a long meeting', async () => {
    const result = await run(Array.from({ length: 60 }, (_, index) => ({ start: index * 5, end: index * 5 + 4, text: `Item ${index} is for Harvey onyx.` })));
    expect(result.segments.at(-1).text).toBe('Item 59 is for Harvionyx.');
    expect(result.text).not.toMatch(/Harvey/);
  });
});
