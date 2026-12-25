// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import Markdown, { parseMarkdown } from '../src/ui/Markdown';
import { computeStats } from '../src/ui/stats';
import { formatMeetingTranscript } from '../src/ui/meeting-tools';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('summary Markdown', () => {
  it('parses headings, lists, tasks and paragraphs', () => {
    expect(parseMarkdown('## Decisions\n- Ship **Friday**\n- [x] Book room\n- [ ] Send invite\n\n1. First\n2) Second\nLine one\nline two')).toEqual([
      { type: 'heading', level: 2, text: 'Decisions' },
      { type: 'list', ordered: false, items: [{ text: 'Ship **Friday**', checked: null }, { text: 'Book room', checked: true }, { text: 'Send invite', checked: false }] },
      { type: 'list', ordered: true, items: [{ text: 'First', checked: null }, { text: 'Second', checked: null }] },
      { type: 'paragraph', text: 'Line one line two' },
    ]);
  });

  it('renders React elements without injecting HTML', async () => {
    const host = document.createElement('div');
    const root = createRoot(host);
    await act(async () => root.render(<Markdown source={'# Title\n- [x] Done `code`\n<img src=x onerror=alert(1)> *soft*'} className="meeting-summary" />));
    expect(host.querySelector('.meeting-summary h3')?.textContent).toBe('Title');
    expect(host.querySelector('li.task-item .task-box.is-checked')).not.toBeNull();
    expect(host.querySelector('code')?.textContent).toBe('code');
    expect(host.querySelector('img')).toBeNull();
    expect(host.querySelector('p em')?.textContent).toBe('soft');
    expect(host.textContent).toContain('<img src=x onerror=alert(1)>');
    await act(async () => root.unmount());
  });
});

describe('dictation statistics', () => {
  const now = new Date(2026, 4, 10, 12);
  const day = (offset: number) => new Date(2026, 4, 10 - offset, 9).toISOString();

  it('totals words, speed, time saved and the daily streak', () => {
    const stats = computeStats([
      { createdAt: day(0), text: 'one two three', durationSeconds: 30, wordCount: 60 },
      { createdAt: day(1), text: 'a b c d', durationSeconds: 30 },
      { createdAt: day(2), text: 'hello world' },
      { createdAt: day(4), text: 'older entry' },
    ], now);
    expect(stats.words).toBe(68);
    expect(stats.dictations).toBe(4);
    expect(stats.wordsPerMinute).toBe(64);
    expect(stats.minutesSaved).toBe(1);
    expect(stats.streakDays).toBe(3);
  });

  it('keeps a streak alive until the end of the next day and handles no timed audio', () => {
    expect(computeStats([{ createdAt: day(1), text: 'x' }, { createdAt: day(2), text: 'y' }], now)).toMatchObject({ streakDays: 2, wordsPerMinute: null, minutesSaved: 0 });
    expect(computeStats([], now)).toEqual({ words: 0, dictations: 0, wordsPerMinute: null, streakDays: 0, minutesSaved: 0 });
  });
});

describe('meeting transcript helpers', () => {
  it('stamps segments and groups them into roughly 30-second paragraphs', () => {
    const text = formatMeetingTranscript({ text: 'ignored', segments: [
      { start: 0, end: 4, text: ' Welcome everyone.' }, { start: 5, end: 9, text: 'Agenda first.' },
      { start: 31, end: 35, text: 'Budget next.' }, { start: 3700, end: 3705, text: 'Wrap up.' },
    ] }, 60);
    expect(text).toBe('[01:00] Welcome everyone. Agenda first.\n[01:31] Budget next.\n[1:02:40] Wrap up.');
    expect(formatMeetingTranscript({ text: ' plain text ' })).toBe('plain text');
  });
});
