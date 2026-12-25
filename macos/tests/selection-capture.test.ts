import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createTextInserter } = require('../electron/text-inserter.cjs') as {
  createTextInserter: (options: Record<string, unknown>) => { insert: (text: string) => Promise<unknown>; captureSelection: (options?: { lineCopyEditor?: boolean }) => Promise<string> };
};

function fakeClipboard(initial: Record<string, string>) {
  const formats = new Map(Object.entries(initial).map(([format, value]) => [format, Buffer.from(value)]));
  return {
    formats,
    availableFormats: () => [...formats.keys()],
    readHTML: () => formats.get('text/html')?.toString() ?? '', readRTF: () => '', readImage: () => ({ isEmpty: () => true }),
    // One write replaces everything, as on a real clipboard.
    write: (data: { text?: string; html?: string }) => { formats.clear(); if (data.text) formats.set('text/plain', Buffer.from(data.text)); if (data.html) formats.set('text/html', Buffer.from(data.html)); },
    clear: () => formats.clear(),
    writeText: (text: string) => { formats.clear(); formats.set('text/plain', Buffer.from(text)); },
    readText: () => formats.get('text/plain')?.toString() ?? '',
  };
}

const immediate = async () => {};

describe('selection capture for AI commands', () => {
  it('returns the selected text and restores the previous clipboard', async () => {
    const clipboard = fakeClipboard({ 'text/plain': 'saved clipboard', 'text/html': '<b>saved</b>' });
    const sendCopy = vi.fn(async () => { clipboard.writeText('selected words'); });
    const inserter = createTextInserter({ clipboard, sendPaste: vi.fn(), sendCopy, wait: immediate });
    await expect(inserter.captureSelection()).resolves.toBe('selected words');
    expect(sendCopy).toHaveBeenCalledOnce();
    expect(clipboard.readText()).toBe('saved clipboard');
    expect(clipboard.formats.get('text/html')?.toString()).toBe('<b>saved</b>');
  });

  it('treats an empty copy, a whole-line editor copy, or a copy failure as no selection', async () => {
    const clipboard = fakeClipboard({ 'text/plain': 'keep me' });
    const nothing = createTextInserter({ clipboard, sendPaste: vi.fn(), sendCopy: async () => {}, wait: immediate });
    await expect(nothing.captureSelection()).resolves.toBe('');
    const line = createTextInserter({ clipboard, sendPaste: vi.fn(), sendCopy: async () => { clipboard.writeText('const x = 1;\r\n'); }, wait: immediate });
    await expect(line.captureSelection({ lineCopyEditor: true })).resolves.toBe('');
    const failing = createTextInserter({ clipboard, sendPaste: vi.fn(), sendCopy: async () => { throw new Error('blocked'); }, wait: immediate });
    await expect(failing.captureSelection()).resolves.toBe('');
    expect(clipboard.readText()).toBe('keep me');
  });

  it('keeps a single triple-clicked line outside code editors', async () => {
    const clipboard = fakeClipboard({ 'text/plain': 'keep me' });
    const paragraph = createTextInserter({ clipboard, sendPaste: vi.fn(), sendCopy: async () => { clipboard.writeText('Hello! Here are the most recent jobs:\r\n'); }, wait: immediate });
    await expect(paragraph.captureSelection()).resolves.toBe('Hello! Here are the most recent jobs:\r\n');
    await expect(paragraph.captureSelection({ lineCopyEditor: false })).resolves.toBe('Hello! Here are the most recent jobs:\r\n');
    expect(clipboard.readText()).toBe('keep me');
  });

  it('keeps multi-line selections and is a no-op without a copy helper', async () => {
    const clipboard = fakeClipboard({});
    const multi = createTextInserter({ clipboard, sendPaste: vi.fn(), sendCopy: async () => { clipboard.writeText('line one\nline two\n'); }, wait: immediate });
    await expect(multi.captureSelection()).resolves.toBe('line one\nline two\n');
    const none = createTextInserter({ clipboard, sendPaste: vi.fn(), wait: immediate });
    await expect(none.captureSelection()).resolves.toBe('');
  });
});
