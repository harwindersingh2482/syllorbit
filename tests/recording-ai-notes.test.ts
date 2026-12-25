import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createMeetingNotesAI, SUMMARY_GUIDANCE, SYSTEM_RULES } = require('../electron/meeting-notes-ai.cjs') as {
  createMeetingNotesAI: (deps: Record<string, unknown>) => { summarize: (...args: unknown[]) => Promise<{ text: string }>; ask: (...args: unknown[]) => Promise<{ text: string }> };
  SUMMARY_GUIDANCE: Record<string, string>; SYSTEM_RULES: string;
};
const { createMeetingNotesStore } = require('../electron/meeting-notes-store.cjs') as { createMeetingNotesStore: (file: string, io: Record<string, unknown>) => { create: (title: string) => Promise<{ id: string }>; setSummary: (id: string, text: string, type: string) => Promise<{ summaryType: string; summary: string }> } };

const providers = { list: vi.fn(async () => [{ id: 'p1', name: 'Test', baseUrl: 'https://api.test/v1', model: 'model-x' }]), getSecret: vi.fn(async () => 'secret') };
const podcast = { title: 'Podcast', transcript: '[00:00] Welcome to the show.\n[12:30] The guest says rice exports will grow next year.', thoughts: '', summary: '' };

function capture() {
  const fetcher = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: 'Answer.' } }] }) }));
  return { fetcher, body: () => JSON.parse((fetcher.mock.calls[0][1] as RequestInit).body as string) };
}

describe('AI notes for any recording', () => {
  it('handles podcasts, videos, and other languages, not only meetings', () => {
    expect(SYSTEM_RULES).toMatch(/podcasts/);
    expect(SYSTEM_RULES).toMatch(/Punjabi/);
    expect(SYSTEM_RULES).toMatch(/\[mm:ss\]/);
    expect(SYSTEM_RULES).toMatch(/Do not invent|do not invent/);
  });

  it('builds a podcast recap with topics and timestamps', async () => {
    const { fetcher, body } = capture();
    await createMeetingNotesAI({ providers, fetcher }).summarize('p1', podcast, 'podcast');
    expect(SUMMARY_GUIDANCE.podcast).toMatch(/Topics/);
    expect(body().messages[1].content).toContain(SUMMARY_GUIDANCE.podcast);
    expect(body().messages[1].content).toContain('rice exports');
  });

  it('answers questions about what happened in the recording with timestamps', async () => {
    const { fetcher, body } = capture();
    expect(await createMeetingNotesAI({ providers, fetcher }).ask('p1', podcast, 'What did the guest say about rice?')).toMatchObject({ text: 'Answer.' });
    const request = body().messages[1].content as string;
    expect(request).toMatch(/what happened or what was said/);
    expect(request).toContain('[mm:ss]');
    expect(request).toContain('What did the guest say about rice?');
  });

  it('stores the podcast recap style on a note', async () => {
    let stored = '';
    const store = createMeetingNotesStore('notes.json', { readFile: async () => { if (!stored) throw Object.assign(new Error('missing'), { code: 'ENOENT' }); return stored; }, writeFile: async (_file: string, text: string) => { stored = text; }, rename: async () => undefined, mkdir: async () => undefined });
    const note = await store.create('Episode 12');
    const recap = '## Topics\n- [00:00] Intro';
    const saved = await store.setSummary(note.id, recap, 'podcast');
    expect(saved).toMatchObject({ summaryType: 'podcast', summary: recap });
    await expect(store.setSummary(note.id, 'x', 'poem')).rejects.toThrow(/Invalid meeting summary/);
  });
});
