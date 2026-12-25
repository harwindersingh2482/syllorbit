// Sends recorded sound to disk while the meeting runs.
//
// Pieces are written one at a time and in order. A piece counts as saved only
// when the main process confirms it; until then it is kept here and sent again.
// While one piece is being written, new sound is joined into the next one, so
// a slow disk never builds up a long queue.

export type Piece = { sequence: number; bytes: ArrayBuffer; seconds: number; levels: number[][] };
export type WriterState = { savedSeconds: number; waitingSeconds: number; problem: string; low: boolean };

const MAX_PIECE_BYTES = 8 * 1024 * 1024;

export function createRecordingWriter({ send, onState = () => undefined, retryMs = 2000 }: {
  send: (piece: Piece) => Promise<{ seconds: number; low: boolean }>;
  onState?: (state: WriterState) => void;
  retryMs?: number;
}) {
  type Chunk = { blob: Blob; seconds: number; levels: number[][] };
  const queue: Chunk[] = [];
  let piece: Piece | null = null;
  let sequence = 0;
  let state: WriterState = { savedSeconds: 0, waitingSeconds: 0, problem: '', low: false };
  let latest = 0;
  let closed = false;
  let wake: (() => void) | null = null;
  let pumping: Promise<void> | null = null;

  const report = (patch: Partial<WriterState>) => { state = { ...state, ...patch, waitingSeconds: Math.max(0, latest - (patch.savedSeconds ?? state.savedSeconds)) }; onState(state); };

  async function nextPiece(): Promise<Piece | null> {
    if (piece) return piece;
    if (!queue.length) return null;
    const taken: Chunk[] = [];
    let size = 0;
    while (queue.length && (!taken.length || size + queue[0].blob.size <= MAX_PIECE_BYTES)) { const chunk = queue.shift()!; taken.push(chunk); size += chunk.blob.size; }
    const bytes = await new Blob(taken.map(item => item.blob)).arrayBuffer();
    piece = { sequence: sequence + 1, bytes, seconds: taken[taken.length - 1].seconds, levels: taken.flatMap(item => item.levels) };
    return piece;
  }

  async function pump() {
    for (;;) {
      const current = await nextPiece();
      if (!current || closed) return;
      try {
        const saved = await send(current);
        sequence = current.sequence;
        piece = null;
        report({ savedSeconds: saved.seconds, problem: '', low: saved.low });
      } catch (error) {
        report({ problem: error instanceof Error ? error.message : 'The recording could not be saved' });
        // The same piece is sent again. If it did arrive the first time, the
        // main process recognises it and does not write it twice.
        await new Promise<void>(resolve => { const timer = setTimeout(resolve, retryMs); wake = () => { clearTimeout(timer); resolve(); }; });
        wake = null;
      }
    }
  }
  const start = () => { pumping ||= pump().finally(() => { pumping = null; if ((queue.length || piece) && !closed) start(); }); return pumping; };

  return {
    push(blob: Blob, seconds: number, levels: number[][] = []) {
      if (closed || !blob.size) return;
      latest = Math.max(latest, seconds);
      queue.push({ blob, seconds, levels });
      report({});
      void start();
    },
    /** Resolves true once everything is on disk, or false when time runs out. */
    async flush(timeoutMs = 15000): Promise<boolean> {
      const until = Date.now() + timeoutMs;
      wake?.();
      while (queue.length || piece || pumping) {
        const left = until - Date.now();
        if (left <= 0) return false;
        await Promise.race([pumping || Promise.resolve(), new Promise(resolve => setTimeout(resolve, Math.min(left, 100)))]);
      }
      return true;
    },
    state: () => state,
    /** Stops trying. Used only after the recording was saved or given up. */
    close() { closed = true; queue.length = 0; piece = null; wake?.(); },
  };
}

export type RecordingWriter = ReturnType<typeof createRecordingWriter>;
