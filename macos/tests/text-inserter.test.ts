import { describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
type Inserter = { insert: (text: string) => Promise<{ inserted: boolean }>; captureSelection: () => Promise<string> };
const { createClipboardKeeper, createTextInserter } = require('../electron/text-inserter.cjs') as {
  createTextInserter: (options: Record<string, unknown>) => Inserter;
  createClipboardKeeper: (options: Record<string, unknown>) => () => Promise<{ restore: () => Promise<void>; release: () => void }>;
};

// Behaves like Electron's: every write replaces everything, and what
// writeBuffer stores is not text that another program could read.
function fakeClipboard(start: { text?: string; html?: string }) {
  let now: { text?: string; html?: string } = start;
  return {
    get now() { return now; },
    availableFormats: () => [...(now.text ? ['text/plain'] : []), ...(now.html ? ['text/html'] : [])],
    readText: () => now.text || '', readHTML: () => now.html || '', readRTF: () => '', readImage: () => ({ isEmpty: () => true }),
    writeText: vi.fn((text: string) => { now = { text }; }), write: vi.fn((data: typeof now) => { now = { ...data }; }),
    clear: vi.fn(() => { now = {}; }), writeBuffer: vi.fn(() => { now = {}; }),
  };
}

describe('clipboard-preserving text insertion', () => {
  it('puts text and formatting back in a form other programs can read', async () => {
    for (const start of [{ text: 'prior text' }, { text: 'prior', html: '<b>prior</b>' }, {}]) {
      const clipboard = fakeClipboard(start); let pasted = '';
      const { insert } = createTextInserter({ clipboard, sendPaste: async () => { pasted = clipboard.now.text || ''; }, wait: async () => undefined });
      await expect(insert('spoken words')).resolves.toEqual({ inserted: true });
      expect(pasted).toBe('spoken words'); expect(clipboard.now).toEqual(start); expect(clipboard.writeBuffer).not.toHaveBeenCalled();
    }
  });

  it('lets the helper hold the clipboard, and leaves something newer alone', async () => {
    const clipboard = fakeClipboard({ text: 'prior' });
    const held = { restore: vi.fn(async () => undefined), release: vi.fn() };
    const options = { clipboard, keepClipboard: async () => held, wait: async () => undefined };
    await createTextInserter({ ...options, sendPaste: async () => undefined }).insert('words');
    expect(held.restore).toHaveBeenCalledOnce(); expect(held.release).not.toHaveBeenCalled();
    await createTextInserter({ ...options, sendPaste: async () => { clipboard.writeText('copied meanwhile'); } }).insert('words');
    expect(held.restore).toHaveBeenCalledOnce(); expect(held.release).toHaveBeenCalledOnce(); expect(clipboard.now.text).toBe('copied meanwhile');
  });

  it('still saves the text when the helper is missing', async () => {
    const clipboard = fakeClipboard({ text: 'prior' });
    await createTextInserter({ clipboard, keepClipboard: async () => { throw new Error('missing'); }, sendPaste: async () => undefined, wait: async () => undefined }).insert('words');
    expect(clipboard.now).toEqual({ text: 'prior' });
  });

  it('speaks the helper\'s protocol and gives up on a silent helper', async () => {
    const start = (answer: boolean) => {
      const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stdin: Object.assign(new EventEmitter(), { end: vi.fn((line?: string) => { if (line === 'restore\n') child.stdout.emit('data', 'restored\r\n'); }) }), kill: vi.fn() });
      if (answer) setTimeout(() => child.stdout.emit('data', Buffer.from('kept\r\n')), 0);
      return child;
    };
    const child = start(true), spawn = vi.fn(() => child);
    const held = await createClipboardKeeper({ spawn, helperPath: 'helper.exe' })();
    expect(spawn).toHaveBeenCalledWith('helper.exe', ['--keep-clipboard'], expect.anything());
    await held.restore(); expect(child.stdin.end).toHaveBeenCalledWith('restore\n');
    const silent = start(false);
    await expect(createClipboardKeeper({ spawn: () => silent, helperPath: 'helper.exe', timeoutMs: 10 })()).rejects.toThrow('did not answer');
    expect(silent.kill).toHaveBeenCalled();
  });

  it('restores the clipboard after paste-helper failure and rejects invalid payloads', async () => {
    const clipboard = fakeClipboard({ text: 'saved' });
    const inserter = createTextInserter({ clipboard, sendPaste: vi.fn(async () => { throw new Error('SendInput failed'); }), wait: async () => undefined });
    await expect(inserter.insert('words')).rejects.toThrow('SendInput failed');
    expect(clipboard.now).toEqual({ text: 'saved' });
    await expect(inserter.insert('')).rejects.toThrow(/invalid text/i);
  });

  it('restores the clipboard promptly after paste completes', async () => {
    const wait = vi.fn(async () => undefined);
    await createTextInserter({ clipboard: fakeClipboard({}), sendPaste: vi.fn(async () => undefined), wait }).insert('quick text');
    expect(wait).toHaveBeenCalledWith(500);
  });
});
