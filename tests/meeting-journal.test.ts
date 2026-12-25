import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { createMeetingJournal } = require('../electron/meeting-journal.cjs');

let dir: string;
const opened: { suspend: () => Promise<void> }[] = [];
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'syllorbit-journal-')); });
afterEach(async () => { for (const journal of opened.splice(0)) await journal.suspend(); fs.rmSync(dir, { recursive: true, force: true }); });

const recordings = () => path.join(dir, 'recordings');
const root = () => path.join(dir, 'meeting-journal');
const open = (io: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => { const journal = createMeetingJournal({ root: root(), recordingsDir: recordings(), io: { ...fs.promises, ...io }, ...extra }); opened.push(journal); return journal; };
const head = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);
const piece = (index: number, size = 400) => Buffer.concat([index === 1 ? head : Buffer.alloc(0), Buffer.alloc(size, index)]);
const request = { noteId: 'note-1', mimeType: 'audio/webm;codecs=opus', start: 1200, inputs: { microphone: true, computer: true } };

async function record(journal: any, count: number) {
  const { id } = await journal.begin(request);
  const sent: Buffer[] = [];
  for (let index = 1; index <= count; index += 1) { sent.push(piece(index)); expect(await journal.append(id, { sequence: index, bytes: piece(index), seconds: index * 2 })).toMatchObject({ sequence: index, seconds: index * 2 }); }
  return { id, audio: Buffer.concat(sent) };
}

describe('meeting recordings are saved while they run', () => {
  it('finishes with one file, its checksum and its place on the timeline', async () => {
    const journal = open();
    const { id, audio } = await record(journal, 5);
    await journal.gap(id, { at: 6, reason: 'Paused', seconds: 30 });
    const part = await journal.finish(id, { seconds: 10.4 });
    expect(fs.readFileSync(part.path).equals(audio)).toBe(true);
    expect(part).toMatchObject({ id, noteId: 'note-1', start: 1200, duration: 10.4, bytes: audio.length, status: 'ready', checksum: createHash('sha256').update(audio).digest('hex'), gaps: [{ at: 6, reason: 'Paused', seconds: 30 }] });
    await journal.forget(id);
    expect(await journal.pending()).toEqual([]);
  });

  it('recovers every acknowledged piece after a crash and cuts off a half-written tail', async () => {
    const { id, audio } = await record(open(), 6);
    // The process died: more bytes reached the file but were never confirmed.
    fs.appendFileSync(path.join(root(), id, 'audio.part'), Buffer.alloc(150, 9));
    fs.appendFileSync(path.join(root(), id, 'journal.jsonl'), '{"type":"chunk","sequence":7,"off');
    const next = open();
    expect(await next.pending()).toMatchObject([{ id, noteId: 'note-1', state: 'recoverable', seconds: 12, bytes: audio.length, missingSeconds: 0 }]);
    const part = await next.recover(id);
    expect(fs.readFileSync(part.path).equals(audio)).toBe(true);
    expect(part).toMatchObject({ status: 'recovered', duration: 12 });
    expect(part.gaps.at(-1)).toMatchObject({ at: 12, reason: 'Recording was interrupted here' });
  });

  it('recovers everything after the disk filled up half-way through a journal line', async () => {
    let failOnce = true;
    const io = { open: async (file: string, flags: string) => {
      const handle: any = await fs.promises.open(file, flags);
      if (!file.endsWith('journal.jsonl')) return handle;
      const write = handle.appendFile.bind(handle);
      handle.appendFile = async (text: string) => { if (failOnce && text.includes('"sequence":3')) { failOnce = false; await write(text.slice(0, 20)); throw Object.assign(new Error('full'), { code: 'ENOSPC' }); } return write(text); };
      return handle;
    } };
    const journal = open(io);
    const { id } = await journal.begin(request);
    const sent: Buffer[] = [];
    for (let index = 1; index <= 5; index += 1) {
      const send = () => journal.append(id, { sequence: index, bytes: piece(index), seconds: index * 2 });
      if (index === 3) await expect(send()).rejects.toMatchObject({ code: 'disk-full' });
      expect(await send()).toMatchObject({ sequence: index });
      sent.push(piece(index));
    }
    await journal.suspend();
    const part = await open().recover(id);
    expect(part).toMatchObject({ duration: 10 });
    expect(fs.readFileSync(part.path).equals(Buffer.concat(sent))).toBe(true);
  });

  it('keeps the audio before a damaged piece and reports how much is missing', async () => {
    const { id } = await record(open(), 5);
    const file = path.join(root(), id, 'audio.part');
    const bytes = fs.readFileSync(file); bytes[4 + 400 * 3 + 10] ^= 0xff; fs.writeFileSync(file, bytes);
    const next = open();
    expect(await next.pending()).toMatchObject([{ state: 'recoverable', seconds: 6, missingSeconds: 4 }]);
    const part = await next.recover(id);
    expect(part.bytes).toBe(4 + 400 * 3);
    expect(part.gaps.at(-1)).toMatchObject({ at: 6, seconds: 4 });
  });

  it('survives a crash after the audio was finished but before the note knew about it', async () => {
    const journal = open();
    const { id, audio } = await record(journal, 3);
    const finished = await journal.finish(id, {});
    const next = open();
    expect(await next.pending()).toMatchObject([{ id, state: 'finished', bytes: audio.length }]);
    expect(await next.recover(id)).toMatchObject({ path: finished.path, status: 'ready', duration: 6 });
  });

  it('confirms a repeated piece once and refuses one that is out of order', async () => {
    const journal = open();
    const { id, audio } = await record(journal, 2);
    expect(await journal.append(id, { sequence: 2, bytes: piece(2), seconds: 4 })).toMatchObject({ sequence: 2, bytes: audio.length });
    await expect(journal.append(id, { sequence: 4, bytes: piece(4), seconds: 8 })).rejects.toThrow(/out of order/);
    expect((await journal.finish(id, {})).bytes).toBe(audio.length);
  });

  it('never confirms audio the disk refused, then continues when space is back', async () => {
    let full = false;
    const io = { open: async (file: string, flags: string) => {
      const handle = await fs.promises.open(file, flags);
      if (!file.endsWith('audio.part')) return handle;
      return new Proxy(handle, { get: (target, key) => {
        if (key === 'write') return async (buffer: Buffer, offset: number, length: number, position: number) => {
          if (!full) return target.write(buffer, offset, length, position);
          await target.write(buffer, offset, Math.min(50, length), position);
          throw Object.assign(new Error('no space'), { code: 'ENOSPC' });
        };
        const value = (target as any)[key]; return typeof value === 'function' ? value.bind(target) : value;
      } });
    } };
    const journal = open(io);
    const { id, audio } = await record(journal, 2);
    full = true;
    await expect(journal.append(id, { sequence: 3, bytes: piece(3), seconds: 6 })).rejects.toMatchObject({ code: 'disk-full' });
    expect(await open().pending()).toMatchObject([{ seconds: 4, bytes: audio.length }]);
    full = false;
    await journal.append(id, { sequence: 3, bytes: piece(3), seconds: 6 });
    const part = await journal.finish(id, {});
    expect(fs.readFileSync(part.path).equals(Buffer.concat([audio, piece(3)]))).toBe(true);
  });

  it('refuses to start without enough room and warns when space is low', async () => {
    const space = (mb: number) => ({ statfs: async () => ({ bavail: mb, bsize: 1024 * 1024 }) });
    await expect(open(space(50)).begin(request)).rejects.toMatchObject({ code: 'disk-full' });
    expect(fs.existsSync(path.join(recordings()))).toBe(false);
    expect(await open(space(300)).begin(request)).toMatchObject({ low: true });
  });

  it('refuses a second recording, other formats and ids that are not its own', async () => {
    const journal = open();
    const { id } = await journal.begin(request);
    await expect(journal.begin(request)).rejects.toThrow(/already being recorded/);
    await expect(journal.append(id, { sequence: 1, bytes: Buffer.from('MZ not audio'), seconds: 1 })).rejects.toThrow(/format/);
    expect(() => journal.append('../../settings', { sequence: 1, bytes: head, seconds: 1 })).toThrow(/not active/);
    await expect(journal.discard('../../settings')).rejects.toThrow(/Invalid recording/);
  });

  it('exports the intact audio without deciding for the user, then discards on request', async () => {
    const { id, audio } = await record(open(), 3);
    fs.appendFileSync(path.join(root(), id, 'audio.part'), 'tail');
    const next = open();
    const target = path.join(dir, 'copy.webm');
    await next.exportPartial(id, target);
    expect(fs.readFileSync(target).equals(audio)).toBe(true);
    expect(await next.pending()).toHaveLength(1);
    await next.discard(id);
    expect(await next.pending()).toEqual([]);
    expect(fs.existsSync(path.join(root(), id))).toBe(false);
  });

  it('forgets a start that captured nothing and removes everything belonging to a deleted note', async () => {
    await open().begin(request);
    expect(await open().pending()).toEqual([]);
    await record(open(), 2);
    expect(await open().discardForNote('other')).toBe(0);
    expect(await open().discardForNote('note-1')).toBe(1);
    expect(fs.readdirSync(root())).toEqual([]);
  });
});
