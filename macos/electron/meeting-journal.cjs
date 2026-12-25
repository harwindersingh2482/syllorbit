// Writes a meeting to disk while it is being recorded.
//
// Each recording has its own folder: `audio.part` holds the sound and
// `journal.jsonl` lists every piece that was safely written, with its position
// and checksum. The renderer is told a piece is saved only after both files
// have been flushed, so after a crash everything it was told about can be read
// back, and anything half-written at the end is recognised and cut off.

const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const VERSION = 1;
const MB = 1024 * 1024;
const MIN_FREE_BYTES = 200 * MB;
const LOW_FREE_BYTES = 500 * MB;
const MAX_CHUNK_BYTES = 32 * MB;
const EXTENSIONS = Object.freeze({ webm: 'webm', ogg: 'ogg' });
const ID = /^[a-f0-9-]{36}$/;

const digest = bytes => createHash('sha256').update(bytes).digest('hex').slice(0, 32);
const fail = (message, code) => Object.assign(new Error(message), { code });

function extensionFor(mimeType, first) {
  if (/webm/i.test(mimeType) && first.length >= 4 && first.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return EXTENSIONS.webm;
  if (/ogg/i.test(mimeType) && first.length >= 4 && first.subarray(0, 4).toString('latin1') === 'OggS') return EXTENSIONS.ogg;
  throw fail('Recording format validation failed', 'format');
}

function readableError(error) {
  if (error?.code === 'ENOSPC') return fail('The disk is full, so new audio cannot be saved. Free some space; recording continues and saving will be tried again.', 'disk-full');
  if (['EACCES', 'EPERM', 'EBUSY'].includes(error?.code)) return fail('The recording file is blocked by another program. Saving will be tried again.', 'blocked');
  return error;
}

function createMeetingJournal({ root, recordingsDir, io, now = () => new Date(), minFreeBytes = MIN_FREE_BYTES, lowFreeBytes = LOW_FREE_BYTES }) {
  const active = new Map();
  const folder = id => { if (typeof id !== 'string' || !ID.test(id)) throw fail('Invalid recording', 'invalid'); return path.join(root, id); };

  async function freeBytes() {
    if (typeof io.statfs !== 'function') return null;
    try { const info = await io.statfs(root); return Number(info.bavail) * Number(info.bsize); } catch { return null; }
  }

  // One change at a time per recording, in the order it was asked for.
  function inOrder(session, action) {
    const run = session.queue.then(action);
    session.queue = run.catch(() => undefined);
    return run;
  }

  const session = id => { const found = active.get(id); if (!found) throw fail('This recording is not active', 'inactive'); return found; };
  async function note(current, line) {
    // A line that failed half-way (a full disk) is closed off first, so it
    // cannot swallow the next one.
    const text = `${current.torn ? '\n' : ''}${JSON.stringify(line)}\n`;
    current.torn = true;
    await current.log.appendFile(text, 'utf8');
    await current.log.datasync();
    current.torn = false;
  }

  async function begin({ noteId, mimeType, start = 0, inputs = {} }) {
    if (typeof noteId !== 'string' || !noteId || noteId.length > 64 || typeof mimeType !== 'string' || !/^(audio|video)\/(webm|ogg)/i.test(mimeType)) throw fail('Invalid recording request', 'invalid');
    if (active.size) throw fail('Another meeting is already being recorded', 'busy');
    await io.mkdir(root, { recursive: true });
    const free = await freeBytes();
    if (free !== null && free < minFreeBytes) throw fail(`There is only ${Math.floor(free / MB)} MB free on this disk. Free at least ${Math.ceil(minFreeBytes / MB)} MB before recording.`, 'disk-full');
    const id = randomUUID();
    const dir = folder(id);
    await io.mkdir(dir, { recursive: true });
    const audio = await io.open(path.join(dir, 'audio.part'), 'w');
    let log;
    try { log = await io.open(path.join(dir, 'journal.jsonl'), 'a'); } catch (error) { await audio.close(); throw error; }
    const current = { id, noteId, mimeType, start, audio, log, queue: Promise.resolve(), sequence: 0, length: 0, seconds: 0, extension: '', hash: createHash('sha256'), gaps: [], levels: [], last: null };
    await note(current, { type: 'begin', version: VERSION, id, noteId, mimeType, start, inputs: { microphone: inputs.microphone === true, computer: inputs.computer === true }, createdAt: now().toISOString() });
    active.set(id, current);
    return { id, freeBytes: free, low: free !== null && free < lowFreeBytes };
  }

  // `sequence` counts from 1. Sending the same piece twice (after a lost
  // reply) is confirmed again without writing it twice.
  // `levels` is how loud each input was: [second, microphone, computer].
  const cleanLevels = levels => (Array.isArray(levels) ? levels : []).slice(0, 2000).filter(row => Array.isArray(row) && row.length === 3 && row.every(Number.isFinite)).map(row => row.map(value => Math.round(value * 1000) / 1000));

  function append(id, { sequence, bytes, seconds, levels }) {
    const current = session(id);
    return inOrder(current, async () => {
      const data = Buffer.from(bytes || []);
      if (!Number.isInteger(sequence) || !data.length || data.length > MAX_CHUNK_BYTES || !Number.isFinite(seconds) || seconds < 0 || seconds > 86400) throw fail('Invalid recording data', 'invalid');
      const checksum = digest(data);
      const heard = cleanLevels(levels);
      if (sequence === current.sequence && current.last?.checksum === checksum) return current.last.reply;
      if (sequence !== current.sequence + 1) throw fail('Recording data arrived out of order', 'order');
      if (!current.extension) current.extension = extensionFor(current.mimeType, data);
      try {
        // Written at a fixed position, so a retry after a failure overwrites
        // the unfinished attempt instead of following it.
        let done = 0;
        while (done < data.length) done += (await current.audio.write(data, done, data.length - done, current.length + done)).bytesWritten;
        await current.audio.datasync();
        await note(current, { type: 'chunk', sequence, offset: current.length, length: data.length, checksum, seconds, ...(heard.length ? { levels: heard } : {}) });
      } catch (error) { throw readableError(error); }
      current.levels.push(...heard);
      current.hash.update(data);
      current.length += data.length;
      current.sequence = sequence;
      current.seconds = Math.max(current.seconds, seconds);
      const free = sequence % 30 === 1 ? await freeBytes() : current.free ?? null;
      current.free = free;
      const reply = { sequence, seconds: current.seconds, bytes: current.length, low: free !== null && free < lowFreeBytes };
      current.last = { checksum, reply };
      return reply;
    });
  }

  function gap(id, { at, reason, seconds }) {
    const current = session(id);
    return inOrder(current, async () => {
      if (!Number.isFinite(at) || at < 0 || typeof reason !== 'string' || !reason || reason.length > 100) throw fail('Invalid recording note', 'invalid');
      const entry = { at, reason, ...(Number.isFinite(seconds) && seconds >= 0 ? { seconds } : {}) };
      current.gaps.push(entry);
      await note(current, { type: 'gap', ...entry });
      return entry;
    });
  }

  async function close(current) {
    for (const handle of [current.audio, current.log]) { try { await handle.close(); } catch { /* already closed */ } }
    active.delete(current.id);
  }

  const finalPath = (id, extension) => path.join(recordingsDir, `meeting-${id}.${extension}`);

  // Moves the finished sound beside the other recordings. The journal stays
  // until `forget`, so a crash before the note is updated is still recoverable.
  function finish(id, { seconds } = {}) {
    const current = session(id);
    return inOrder(current, async () => {
      if (!current.length) { await close(current); await io.rm(folder(id), { recursive: true, force: true }); throw fail('No meeting audio was captured', 'empty'); }
      const duration = Math.max(current.seconds, Number.isFinite(seconds) ? seconds : 0);
      const checksum = current.hash.digest('hex');
      const target = finalPath(id, current.extension);
      await note(current, { type: 'finish', seconds: duration, checksum, extension: current.extension });
      await close(current);
      await io.mkdir(recordingsDir, { recursive: true });
      await io.rename(path.join(folder(id), 'audio.part'), target);
      return { id, noteId: current.noteId, path: target, start: current.start, duration, bytes: current.length, checksum, gaps: current.gaps, levels: current.levels, source: 'capture', status: 'ready' };
    });
  }

  function abandon(id) {
    const current = session(id);
    return inOrder(current, async () => { await close(current); await io.rm(folder(id), { recursive: true, force: true }); return { discarded: true }; });
  }

  const forget = async id => { if (!active.has(id)) await io.rm(folder(id), { recursive: true, force: true }); };

  // Reads one unfinished recording and works out how much of it is intact.
  async function inspect(id) {
    const dir = folder(id);
    let text;
    try { text = await io.readFile(path.join(dir, 'journal.jsonl'), 'utf8'); } catch { return { id, state: 'damaged', seconds: 0, bytes: 0 }; }
    const lines = [];
    for (const line of text.split('\n')) { if (!line) continue; try { lines.push(JSON.parse(line)); } catch { /* cut off by a crash or a full disk; the sound itself is checked below */ } }
    const head = lines[0];
    if (head?.type !== 'begin' || head.id !== id || typeof head.noteId !== 'string') return { id, state: 'damaged', seconds: 0, bytes: 0 };
    const gaps = lines.filter(line => line.type === 'gap').map(({ at, reason, seconds }) => ({ at, reason, ...(Number.isFinite(seconds) ? { seconds } : {}) }));
    const base = { id, noteId: head.noteId, start: Number(head.start) || 0, createdAt: head.createdAt, mimeType: head.mimeType, gaps, levels: lines.filter(line => line.type === 'chunk').flatMap(line => cleanLevels(line.levels)) };
    const finished = lines.find(line => line.type === 'finish');
    if (finished) {
      const file = finalPath(id, EXTENSIONS[finished.extension] || 'webm');
      try { const info = await io.stat(file); return { ...base, state: 'finished', file, seconds: finished.seconds, bytes: info.size, checksum: finished.checksum }; } catch { /* the move had not happened yet */ }
    }
    const file = path.join(dir, 'audio.part');
    const hash = createHash('sha256');
    let seconds = 0, bytes = 0, extension = '', broken = false, promised = 0;
    let handle = null;
    try {
      handle = await io.open(file, 'r');
      for (const line of lines) {
        if (line.type !== 'chunk') continue;
        promised = Math.max(promised, Number(line.seconds) || 0);
        if (broken) continue;
        if (line.offset !== bytes || !Number.isInteger(line.length) || line.length <= 0 || line.length > MAX_CHUNK_BYTES) { broken = true; continue; }
        const data = Buffer.alloc(line.length);
        const { bytesRead } = await handle.read(data, 0, line.length, line.offset);
        if (bytesRead !== line.length || digest(data) !== line.checksum) { broken = true; continue; }
        if (!extension) { try { extension = extensionFor(head.mimeType, data); } catch { broken = true; continue; } }
        hash.update(data);
        bytes += line.length;
        seconds = Math.max(seconds, Number(line.seconds) || 0);
      }
    } catch { broken = true; } finally { await handle?.close(); }
    if (!bytes) return { ...base, state: lines.length > 1 ? 'damaged' : 'empty', seconds: 0, bytes: 0 };
    return { ...base, state: 'recoverable', file, seconds, bytes, extension, checksum: hash.digest('hex'), missingSeconds: Math.max(0, promised - seconds) };
  }

  async function pending() {
    let entries;
    try { entries = await io.readdir(root, { withFileTypes: true }); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    const found = [];
    for (const entry of entries) if (entry.isDirectory() && ID.test(entry.name) && !active.has(entry.name)) found.push(await inspect(entry.name));
    // Nothing was recorded, so there is nothing to ask the user about.
    for (const item of found.filter(row => row.state === 'empty')) await forget(item.id);
    return found.filter(row => row.state !== 'empty').sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  }

  // Turns the intact audio into an ordinary part. The caller attaches it to
  // the note and then calls `forget`.
  async function recover(id) {
    if (active.has(id)) throw fail('This recording is still running', 'busy');
    const found = await inspect(id);
    if (found.state === 'finished') return { id, noteId: found.noteId, path: found.file, start: found.start, duration: found.seconds, bytes: found.bytes, checksum: found.checksum, gaps: found.gaps, levels: found.levels, source: 'capture', status: 'ready' };
    if (found.state !== 'recoverable') throw fail('No usable audio was found in this recording', 'damaged');
    const target = finalPath(id, found.extension);
    await io.mkdir(recordingsDir, { recursive: true });
    await io.truncate(found.file, found.bytes);
    await io.rename(found.file, target);
    const gaps = [...found.gaps, { at: found.seconds, reason: 'Recording was interrupted here', ...(found.missingSeconds ? { seconds: found.missingSeconds } : {}) }];
    return { id, noteId: found.noteId, path: target, start: found.start, duration: found.seconds, bytes: found.bytes, checksum: found.checksum, gaps, levels: found.levels.filter(row => row[0] <= found.seconds), source: 'capture', status: 'recovered' };
  }

  // Copies the intact audio elsewhere and leaves the recording to be decided on.
  async function exportPartial(id, target) {
    if (typeof target !== 'string' || !path.isAbsolute(target)) throw fail('Choose where to save the audio', 'invalid');
    const found = await inspect(id);
    if (!['recoverable', 'finished'].includes(found.state)) throw fail('No usable audio was found in this recording', 'damaged');
    await io.copyFile(found.file, target);
    await io.truncate(target, found.bytes);
    return { path: target, seconds: found.seconds };
  }

  async function discard(id) {
    if (active.has(id)) return abandon(id);
    const found = await inspect(id);
    if (found.state === 'finished') await io.rm(found.file, { force: true });
    await forget(id);
    return { discarded: true };
  }

  return Object.freeze({
    begin, append, gap, finish, abandon, forget, pending, recover, exportPartial, discard, inspect,
    isActive: () => active.size > 0,
    activeNote: () => [...active.values()][0]?.noteId || '',
    async discardForNote(noteId) { let count = 0; for (const item of await pending()) if (item.noteId === noteId) { await discard(item.id); count += 1; } return count; },
    async pruneOlderThan(date) { let count = 0; for (const item of await pending()) if (Date.parse(item.createdAt) < date.getTime()) { await discard(item.id); count += 1; } return count; },
    // Leaves the files as they are; the next start offers to recover them.
    async suspend() { for (const current of [...active.values()]) await inOrder(current, () => close(current)); },
  });
}

module.exports = { createMeetingJournal, extensionFor, MIN_FREE_BYTES, LOW_FREE_BYTES };
