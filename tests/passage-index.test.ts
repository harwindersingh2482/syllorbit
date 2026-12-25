import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createPassageIndex, tokenize } = require('../electron/passage-index.cjs');
const { upgradeNote } = require('../electron/meeting-model.cjs');

let clock = Date.parse('2026-12-01T09:00:00Z');
function note(id: string, title: string, transcript: string, extra: Record<string, unknown> = {}) {
  clock += 3600_000;
  return upgradeNote({ id, title, transcript, thoughts: '', summary: '', status: 'ready', createdAt: new Date(clock).toISOString(), updatedAt: new Date(clock).toISOString(), chat: [], ...extra });
}
async function indexed(notes: unknown[]) { const index = createPassageIndex(); await index.sync(notes); return index; }

const filler = (count: number, from = 0) => Array.from({ length: count }, (_, i) => `[${String(Math.floor((from + i * 8) / 60)).padStart(2, '0')}:${String((from + i * 8) % 60).padStart(2, '0')}] Ordinary talk number ${i} about the garden and weather.`).join('\n');

const library = [
  ...Array.from({ length: 5 }, (_, i) => note(`f${i}`, `Filler ${i}`, filler(20))),
  note('ai', 'Planning', '[00:05] The AI budget for Q2 is approved by Nadia.\n[00:12] It starts in April.'),
  note('code', 'Tooling', '[00:03] We build it in C++ and automate with n8n.\n[00:09] The file is src/ui/App.tsx and the ticket is ABC-1423.'),
  note('pa', 'ਪਰਿਵਾਰ', '[00:04] ਹਰਪ੍ਰੀਤ ਨੇ ਕਿਹਾ ਕਿ ਮੀਟਿੰਗ ਸ਼ੁੱਕਰਵਾਰ ਨੂੰ ਹੈ।\n[00:11] ਗੁਰਪ੍ਰੀਤ ਬਜਟ ਭੇਜੇਗਾ।'),
  note('hi', 'बैठक', '[00:06] बजट शुक्रवार को भेजा जाएगा।'),
];

describe('one local index for every meeting search', () => {
  it('finds short words, codes and symbols that used to be ignored', async () => {
    const index = await indexed(library);
    for (const [query, id, quote] of [['AI', 'ai', /AI budget/], ['Q2', 'ai', /Q2/], ['C++', 'code', /C\+\+/], ['n8n', 'code', /n8n/], ['src/ui/App.tsx', 'code', /App\.tsx/], ['ABC-1423', 'code', /ABC-1423/]] as const) {
      const { hits } = index.search(query);
      expect(hits[0]?.noteId, query).toBe(id);
      expect(hits[0].quote, query).toMatch(quote);
      expect(new Set(hits.map((hit: { noteId: string }) => hit.noteId)).size, query).toBe(1);
    }
  });

  it('keeps Punjabi and Hindi vowel signs inside the word', async () => {
    expect(tokenize('ਹਰਪ੍ਰੀਤ ਨੇ').map((token: { key: string }) => token.key)).toEqual(['ਹਰਪ੍ਰੀਤ', 'ਨੇ']);
    const index = await indexed(library);
    expect(index.search('ਹਰਪ੍ਰੀਤ').hits[0]).toMatchObject({ noteId: 'pa', start: 4 });
    expect(index.search('ਗੁਰਪ੍ਰੀਤ').hits[0]).toMatchObject({ noteId: 'pa', start: 11 });
    expect(index.search('शुक्रवार').hits[0]).toMatchObject({ noteId: 'hi', start: 6 });
  });

  it('accepts another form of a word and a close spelling of a long name', async () => {
    const index = await indexed([...library, note('v', 'Vendors', '[00:02] Vaibhavraj sent the approval for José.')]);
    expect(index.search('approve Vaibhavaraj').hits[0].noteId).toBe('v');
    expect(index.search('Jose').hits[0].noteId).toBe('v');
  });

  it('returns nothing for words that are not there, and falls back to exact characters', async () => {
    const index = await indexed(library);
    expect(index.search('zebracorn')).toMatchObject({ hits: [], total: 0 });
    expect(index.search('udget for').hits[0]).toMatchObject({ noteId: 'ai', start: 5 });
    expect(index.search('"starts in April"')).toMatchObject({ exact: true, total: 1 });
  });

  it('gives the line, its time and the neighbouring lines', async () => {
    const lines = `${filler(400)}\n[53:20] The caterer is confirmed for the banquet.\n[53:28] Good.\n${filler(400, 3220)}`;
    const index = await indexed([...library, note('long', 'Long day', lines)]);
    const { broad, hits } = index.evidence('Is the caterer confirmed?');
    expect(broad).toBe(false);
    expect(hits[0]).toMatchObject({ noteId: 'long', start: 3200, quote: 'The caterer is confirmed for the banquet.' });
    expect(hits[0].before.text).toContain('Ordinary talk'); expect(hits[0].after.text).toBe('Good.');
  });

  it('abstains when a name or code in the question was never said', async () => {
    const index = await indexed(library);
    expect(index.evidence('Who approved Q2?').hits[0]).toMatchObject({ noteId: 'ai', start: 5 });
    expect(index.evidence('Who approved Q7?')).toMatchObject({ broad: false, hits: [], missing: ['Q7'] });
    expect(index.evidence('What did Rosalind approve?')).toMatchObject({ hits: [], missing: ['Rosalind'] });
    expect(index.evidence('What was this about?')).toMatchObject({ broad: true });
  });

  it('applies the date and meeting scope before ranking', async () => {
    const old = note('old', 'Old launch', '[00:01] Launch launch launch budget.', { createdAt: '2025-01-05T10:00:00Z' });
    const recent = note('new', 'New launch', '[00:01] The launch moved.', { createdAt: '2026-12-20T10:00:00Z' });
    const index = await indexed([old, recent]);
    expect(index.evidence('When is the launch?', { from: '2026-12-01T00:00:00Z' }).hits.map((hit: { noteId: string }) => hit.noteId)).toEqual(['new']);
    expect(index.search('launch', { noteIds: ['old'] }).hits.every((hit: { noteId: string }) => hit.noteId === 'old')).toBe(true);
    expect(index.search('launch', { to: '2024-01-01T00:00:00Z' }).total).toBe(0);
  });

  it('follows edits and forgets the words of deleted notes', async () => {
    const index = await indexed(library);
    const edited = { ...note('ai', 'Planning', '[00:05] The marzipan budget is approved.'), updatedAt: '2026-12-24T00:00:00Z' };
    expect(await index.sync([...library.filter(item => item.id !== 'ai'), edited])).toMatchObject({ updated: 1 });
    expect(index.search('marzipan').hits[0].noteId).toBe('ai');
    expect(index.search('Nadia').total).toBe(0);
    await index.sync([]);
    expect(index.has('marzipan')).toBe(false);
    expect(index.stats()).toEqual({ notes: 0, passages: 0, words: 0 });
  });

  it('never offers a generated summary as evidence', async () => {
    const index = await indexed([note('s', 'Sync', '[00:01] Hello there.', { summary: 'The moonshot was approved.' })]);
    expect(index.search('moonshot').hits[0].kind).toBe('summary');
    expect(index.evidence('Who approved the moonshot?').hits).toEqual([]);
  });

  it('puts the known line in the first five for a large library', async () => {
    const people = ['Anika', 'Bilal', 'Chidi', 'Daria', 'Emeka', 'Farah', 'Goran', 'Hana', 'Ivor', 'Jaya'];
    const things = ['invoice', 'warehouse', 'brochure', 'contract', 'prototype', 'survey', 'budget', 'website', 'logo', 'training'];
    const notes: unknown[] = [];
    const questions: { ask: string; id: string; at: number }[] = [];
    for (let i = 0; i < 1000; i += 1) {
      const person = people[i % 10], thing = things[Math.floor(i / 10) % 10], code = `R${100 + i}`;
      const at = 8 * 60;
      notes.push(note(`n${i}`, `Weekly ${i}`, `${filler(60)}\n[08:00] ${person} will finish the ${thing} for release ${code} soon.\n${filler(60, 488)}`));
      if (i % 5 === 0) questions.push({ ask: `Who will finish the ${thing} for release ${code}?`, id: `n${i}`, at });
    }
    const index = await indexed(notes);
    const found = questions.filter(({ ask, id, at }) => index.evidence(ask, { limit: 5 }).hits.some((hit: { noteId: string; start: number }) => hit.noteId === id && Math.abs(hit.start - at) <= 2));
    expect(found.length / questions.length).toBeGreaterThanOrEqual(0.95);
  }, 30000);
});
