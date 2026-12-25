// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRecordingWriter, type Piece } from '../src/audio/recording-writer';
import { installAudio } from './support/meeting-flow';

let restore: () => void;
beforeEach(() => { restore = installAudio().restore; });
afterEach(() => restore());
const blob = (size: number) => new Blob([new Uint8Array(size)]);

describe('sending recorded sound to disk', () => {
  it('writes in order, joins what arrived meanwhile and reports only confirmed time', async () => {
    const sent: Piece[] = [];
    let release: () => void = () => undefined;
    const writer = createRecordingWriter({ send: async piece => { sent.push(piece); if (piece.sequence === 1) await new Promise<void>(resolve => { release = resolve; }); return { seconds: piece.seconds, low: false }; } });
    writer.push(blob(10), 1, [[0, 0.1, 0]]);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    writer.push(blob(20), 2, [[1, 0.2, 0]]); writer.push(blob(30), 3, [[2, 0.3, 0]]);
    expect(writer.state()).toMatchObject({ savedSeconds: 0, waitingSeconds: 3 });
    release();
    expect(await writer.flush()).toBe(true);
    expect(sent.map(piece => [piece.sequence, piece.bytes.byteLength, piece.seconds, piece.levels.length])).toEqual([[1, 10, 1, 1], [2, 50, 3, 2]]);
    expect(writer.state()).toMatchObject({ savedSeconds: 3, waitingSeconds: 0, problem: '' });
  });

  it('keeps sound that could not be saved and sends the same piece again', async () => {
    let full = true;
    const sent: Piece[] = [];
    const writer = createRecordingWriter({ retryMs: 10, send: async piece => { sent.push(piece); if (full) throw new Error('The disk is full'); return { seconds: piece.seconds, low: false }; } });
    writer.push(blob(10), 1);
    await vi.waitFor(() => expect(writer.state().problem).toBe('The disk is full'));
    writer.push(blob(10), 2);
    expect(await writer.flush(40)).toBe(false);
    full = false;
    expect(await writer.flush()).toBe(true);
    expect(sent.filter(piece => piece.sequence === 1).every(piece => piece.bytes.byteLength === 10)).toBe(true);
    expect(sent.at(-1)).toMatchObject({ sequence: 2 });
    expect(writer.state()).toMatchObject({ savedSeconds: 2, problem: '' });
  });
});
