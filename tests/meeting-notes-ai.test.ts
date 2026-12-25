import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createMeetingNotesAI } = require('../electron/meeting-notes-ai.cjs') as {
  createMeetingNotesAI: (deps: Record<string, unknown>) => { summarize: (...args: any[]) => Promise<unknown>; ask: (...args: any[]) => Promise<unknown> };
};

describe('meeting notes AI', () => {
  const providers = { list: vi.fn(async () => [{ id: 'p1', name: 'Test', baseUrl: 'https://api.test/v1', model: 'model-x' }]), getSecret: vi.fn(async () => 'secret') };
  const note = { title: 'Planning', transcript: 'Maya will send the draft on Friday.', thoughts: 'Confirm owner.', summary: '' };

  it('requests a selected summary style with explicit groundedness rules', async () => {
    const fetcher = vi.fn(async (_url: string, init: RequestInit) => ({ ok: true, json: async () => ({ choices: [{ message: { content: 'Maya will send a draft Friday.' } }] }) }));
    const ai = createMeetingNotesAI({ providers, fetcher });
    expect(await ai.summarize('p1', note, 'action-items')).toMatchObject({ text: 'Maya will send a draft Friday.', coverage: { complete: true } });
    expect(fetcher.mock.calls[0][1].redirect).toBe('error');
    const body = JSON.parse((fetcher.mock.calls[0][1] as RequestInit).body as string);
    expect(body.messages[0].content).toMatch(/Do not invent|do not invent/i);
    expect(body.messages[1].content).toContain('action-items');
  });

  it('answers from only the supplied note and rejects empty questions or incomplete responses', async () => {
    const fetcher = vi.fn(async () => ({ ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: 'Friday.' } }] }) }));
    const ai = createMeetingNotesAI({ providers, fetcher });
    expect(await ai.ask('p1', note, 'When is the draft due?')).toMatchObject({ text: 'Friday.', sources: [{ quote: 'Maya will send the draft on Friday.' }] });
    await expect(ai.ask('p1', note, '  ')).rejects.toThrow(/question/i);
    const incomplete = createMeetingNotesAI({ providers, fetcher: async () => ({ ok: true, json: async () => ({ choices: [{ finish_reason: 'length', message: { content: 'partial' } }] }) }) });
    await expect(incomplete.ask('p1', note, 'When?')).rejects.toThrow(/incomplete/i);
  });
});
