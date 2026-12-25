// Runs a meeting from the first sound to finished notes, in the main process.
//
// Every step reports its own result on the note (transcript, recap, tasks,
// deletion). A failed step is shown as failed; it is never covered by a later
// success, and audio is deleted only when the chosen rule is really met.

const path = require('node:path');
const { sourceSteps, timelineEnd } = require('./meeting-model.cjs');
const { isInside } = require('./recording-path.cjs');
const { describeRange } = require('./meeting-evidence.cjs');

const messageOf = (error, fallback) => String(error?.message || fallback).replace(/^Error: /, '').slice(0, 400);
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

function createMeetingService({ store, journal, ai, index = null, transcribe, settings, recordingsDir, io, emit = () => {}, diagnostic = () => {}, now = () => new Date() }) {
  const running = new Map(); // noteId -> promise
  let current = null; // { recordingId, noteId }

  const loadNote = async id => { const note = await store.get(id); if (!note) throw new Error('Meeting note was not found'); return note; };
  function changed(note) { emit({ type: 'note', note }); return note; }
  const stage = async (id, name, state, message = '') => changed(await store.setStage(id, name, state, message));

  // ---- Recording ------------------------------------------------------------
  // The list shows the date, so a new title only needs the time.
  const clock = () => now().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  async function start({ noteId = '', title = '', mimeType, inputs }) {
    const existing = noteId ? await loadNote(noteId) : null;
    const note = existing || await store.create(title || `Meeting at ${clock()}`);
    let begun;
    try { begun = await journal.begin({ noteId: note.id, mimeType, start: timelineEnd(note), inputs }); }
    catch (error) { if (!existing) await store.remove(note.id); throw error; }
    current = { recordingId: begun.id, noteId: note.id };
    const recording = changed(await store.update(note.id, { status: 'recording' }));
    return { note: recording, recordingId: begun.id, start: timelineEnd(note), low: begun.low };
  }

  const append = (recordingId, piece) => journal.append(recordingId, piece);
  const gap = (recordingId, entry) => journal.gap(recordingId, entry);
  const mark = async (noteId, entry) => changed(await store.addMark(noteId, entry));

  async function attach(part) {
    const { levels, ...rest } = part;
    const note = changed(await store.addPart(part.noteId, { ...rest, sources: sourceSteps(levels) }));
    // Only now, with the note pointing at the sound, is the journal let go.
    await journal.forget(part.id);
    return note;
  }

  async function finish(recordingId, { seconds } = {}) {
    const noteId = current?.recordingId === recordingId ? current.noteId : journal.activeNote();
    try {
      const part = await journal.finish(recordingId, { seconds });
      await attach(part);
      return { note: changed(await store.update(noteId, { status: 'ready' })), partId: part.id };
    } catch (error) {
      if (noteId) await store.get(noteId).then(async note => { if (note) changed(await store.update(noteId, { status: note.parts.length || note.transcript ? 'ready' : 'draft' })); }).catch(() => undefined);
      throw error;
    } finally { current = null; }
  }

  async function cancel(recordingId) {
    const noteId = current?.recordingId === recordingId ? current.noteId : '';
    await journal.abandon(recordingId);
    current = null;
    if (!noteId) return null;
    const note = await loadNote(noteId);
    return changed(await store.update(noteId, { status: note.parts.length || note.transcript ? 'ready' : 'draft' }));
  }

  // ---- After a crash ----------------------------------------------------------
  async function pending() {
    const found = await journal.pending();
    const titles = new Map((await store.all()).map(note => [note.id, note.title]));
    return found.map(({ id, noteId, createdAt, seconds, state, missingSeconds = 0 }) => ({ id, noteId, title: titles.get(noteId) || 'Meeting without a note', createdAt, seconds, damaged: state === 'damaged', missingSeconds }));
  }

  async function recover(recordingId) {
    const part = await journal.recover(recordingId);
    let note = await store.get(part.noteId);
    // The recording outlives a note that was lost or never saved.
    if (!note) { note = await store.create(`Recovered meeting at ${clock()}`); part.noteId = note.id; }
    await attach(part);
    return { note: changed(await store.update(note.id, { status: 'ready' })), partId: part.id };
  }

  // ---- Transcript, recap, tasks -------------------------------------------------
  const playable = part => part.path && ['ready', 'recovered'].includes(part.status);

  async function transcribePart(id, part, options) {
    const result = await transcribe({ jobId: `meeting-${id}`, recordingPath: part.path, language: options.language || 'auto', durationSeconds: part.end > part.start ? part.end - part.start : undefined, onProgress: message => emit({ type: 'progress', id, message }) });
    if (!String(result.text || '').trim()) throw new Error('No speech was detected in this recording.');
    // An imported file's length is only known once it has been read.
    const heard = Math.max(0, ...(result.segments || []).map(line => Number(line.end) || 0));
    if (heard && part.start + heard > part.end + 0.5) {
      const later = (await loadNote(id)).parts.some(other => other.start >= part.end && other.id !== part.id);
      if (!later) await store.updatePart(id, part.id, { end: Math.min(86400, part.start + heard) });
    }
    return changed(await store.setPartTranscript(id, part.id, result));
  }

  async function transcripts(id, options) {
    const note = await loadNote(id);
    const wanted = note.parts.filter(part => playable(part) && (options.partIds ? options.partIds.includes(part.id) : !note.segments.some(line => line.partId === part.id)));
    if (!wanted.length) {
      if (options.partIds) throw new Error('The audio for this recording is no longer available, so it cannot be transcribed again.');
      return note;
    }
    await stage(id, 'transcript', 'running');
    const failed = [];
    for (const part of wanted) {
      try { await transcribePart(id, part, options); }
      catch (error) { failed.push({ part, message: messageOf(error, 'Transcription failed') }); if (error?.code === 'cancelled') break; }
    }
    const after = await loadNote(id);
    const unavailable = after.parts.filter(part => part.status === 'missing' && !after.segments.some(line => line.partId === part.id)).length;
    if (failed.length) return stage(id, 'transcript', failed.length === wanted.length && !after.segments.length ? 'failed' : 'partial', `${failed.length === 1 ? `The recording from ${describeRange(failed[0].part)} was not transcribed` : `${plural(failed.length, 'recording')} were not transcribed`}: ${failed[0].message}`);
    return stage(id, 'transcript', unavailable ? 'partial' : 'ready', unavailable ? `${plural(unavailable, 'recording')} could not be read.` : '');
  }

  const missingText = coverage => `Not read: ${coverage.missing.slice(0, 5).map(describeRange).join(', ')}${coverage.missing.length > 5 ? ' and more' : ''}.`;

  async function recap(id, { providerId, summaryType }) {
    await stage(id, 'recap', 'running');
    try {
      const note = await loadNote(id);
      const type = summaryType || (note.thoughts.trim() ? 'enhanced' : note.summaryType || 'concise');
      const result = await ai.summarize(providerId, note, type);
      changed(await store.setSummary(id, result.text, type, result));
      return stage(id, 'recap', result.coverage?.complete === false ? 'partial' : 'ready', result.coverage?.complete === false ? missingText(result.coverage) : '');
    } catch (error) { return stage(id, 'recap', 'failed', messageOf(error, 'The recap could not be written')); }
  }

  async function tasks(id, { providerId }) {
    await stage(id, 'tasks', 'running');
    try {
      const result = await ai.claims(providerId, await loadNote(id));
      changed(await store.setClaims(id, result));
      return stage(id, 'tasks', result.coverage?.complete === false ? 'partial' : 'ready', result.coverage?.complete === false ? missingText(result.coverage) : '');
    } catch (error) { return stage(id, 'tasks', 'failed', messageOf(error, 'Decisions and tasks could not be found')); }
  }

  // The outcome in one honest sentence, built from the stages themselves.
  function outcome(note) {
    const { transcript, recap: summary, tasks: list, deletion } = note.stages || {};
    const problems = [transcript?.state === 'failed' && 'the transcript', transcript?.state === 'partial' && 'part of the transcript', summary?.state === 'failed' && 'the recap', list?.state === 'failed' && 'the task list'].filter(Boolean);
    const audio = deletion?.state === 'ready' ? ' The audio was deleted, as you chose.' : deletion?.state === 'failed' ? ' The audio could not be deleted.' : '';
    if (problems.length) return { ok: false, message: `${transcript?.state === 'failed' ? 'Your audio is saved.' : 'Your transcript is saved.'} ${problems.join(' and ').replace(/^./, letter => letter.toUpperCase())} did not finish. You can try again.${audio}` };
    if (summary?.state === 'skipped') return { ok: deletion?.state !== 'failed', message: `Transcript ready. Choose an AI in Settings for a recap and tasks.${audio}` };
    const partly = [summary, list].some(item => item?.state === 'partial');
    return { ok: !partly && deletion?.state !== 'failed', message: `${partly ? 'Notes ready, but part of the recording was not read.' : summary?.state === 'ready' ? 'Transcript, recap and tasks are ready.' : 'Transcript ready.'}${audio}` };
  }

  function process(id, options = {}) {
    if (running.has(id)) return Promise.reject(new Error('This meeting is already being processed'));
    const steps = new Set(options.steps || ['transcript', 'recap', 'tasks']);
    const work = (async () => {
      let note = await loadNote(id);
      if (steps.has('transcript')) note = await transcripts(id, options);
      if (note.stages.transcript?.state !== 'failed' || !steps.has('transcript')) {
        const readable = Boolean(note.transcript.trim() || note.thoughts.trim());
        for (const [name, run] of [['recap', recap], ['tasks', tasks]]) {
          if (!steps.has(name)) continue;
          if (!options.providerId) note = await stage(id, name, 'skipped', 'No AI is chosen.');
          else if (!readable || (name === 'tasks' && !note.segments.length)) note = await stage(id, name, 'skipped', 'There is nothing to read yet.');
          else note = await run(id, options);
        }
      }
      if (steps.has('transcript')) note = await applyAudioRule(id);
      return { note, ...outcome(note) };
    })().finally(() => { running.delete(id); emit({ type: 'progress', id, message: '' }); });
    running.set(id, work);
    return work;
  }

  // ---- Audio on disk --------------------------------------------------------------
  // Removes every file behind a note: all parts and any unfinished recording.
  async function deleteAudio(id) {
    const note = await loadNote(id);
    if (running.has(id) && !note.stages?.transcript) throw new Error('Wait until this meeting has been processed');
    const failed = [];
    for (const part of note.parts.filter(item => item.path)) {
      const file = path.resolve(part.path);
      try {
        // Only files this app keeps in its own folder are ever removed.
        if (isInside(path.resolve(recordingsDir), file)) await io.unlink(file);
      } catch (error) { if (error?.code !== 'ENOENT') { failed.push(part); continue; } }
      await store.updatePart(id, part.id, { path: '', status: 'deleted' });
    }
    try { await journal.discardForNote(id); } catch { failed.push(null); }
    diagnostic('meeting.audio-deleted', failed.length ? 'warn' : 'info', { result: failed.length ? 'partial' : 'success', count: note.parts.length - failed.length });
    if (failed.length) {
      const kept = (await loadNote(id)).parts.filter(part => part.path);
      await store.update(id, { recordingPath: kept.at(-1)?.path || '', audioDeleted: false });
      return stage(id, 'deletion', 'failed', `${plural(failed.length, 'audio file')} could not be deleted. Another program may be using ${failed.length === 1 ? 'it' : 'them'}; Syllorbit will try again.`);
    }
    await store.update(id, { recordingPath: '', audioDeleted: note.parts.length > 0 });
    return stage(id, 'deletion', 'ready');
  }

  async function applyAudioRule(id) {
    const { meetingAudioRule: rule } = await settings.get();
    const note = await loadNote(id);
    if (rule === 'keep' || !rule || !note.parts.some(part => part.path)) return note;
    const { transcript, recap: summary, tasks: list } = note.stages;
    const transcribed = transcript?.state === 'ready' && note.parts.filter(playable).every(part => note.segments.some(line => line.partId === part.id));
    if (!transcribed) return stage(id, 'deletion', 'skipped', 'The audio was kept because the transcript is not complete.');
    if (rule === 'after-notes' && !(summary?.state === 'ready' && list?.state === 'ready')) return stage(id, 'deletion', 'skipped', 'The audio was kept because the recap and tasks are not finished.');
    return deleteAudio(id);
  }

  // A deadline is kept whether or not the AI ever worked. Failed deletions
  // from earlier are tried again here as well.
  async function enforceDeadline() {
    const { meetingAudioDays: days } = await settings.get();
    const before = days > 0 ? now().getTime() - days * 86400000 : -Infinity;
    let count = 0;
    for (const note of await store.all()) {
      if (running.has(note.id) || current?.noteId === note.id || !note.parts.some(part => part.path)) continue;
      if (!(Date.parse(note.createdAt) < before) && note.stages?.deletion?.state !== 'failed') continue;
      const result = await deleteAudio(note.id).catch(() => null);
      if (result?.stages.deletion?.state === 'ready') count += 1;
    }
    if (days > 0) await journal.pruneOlderThan(new Date(before));
    return count;
  }

  async function remove(id) {
    if (running.has(id)) throw new Error('Wait until this meeting has been processed, then delete it');
    if (current?.noteId === id) throw new Error('Stop recording before deleting this meeting');
    const note = await store.get(id);
    if (!note) return { deleted: false };
    const after = await deleteAudio(id);
    if (after.stages.deletion?.state === 'failed') throw new Error(`${after.stages.deletion.message} The note was not deleted.`);
    const deleted = await store.remove(id);
    // Nothing from a deleted meeting may stay searchable.
    await index?.sync(await store.all());
    emit({ type: 'removed', id });
    return { deleted };
  }

  return Object.freeze({
    start, append, gap, mark, finish, cancel, pending, recover, process, deleteAudio, enforceDeadline, remove, outcome,
    exportPartial: (id, target) => journal.exportPartial(id, target),
    discard: id => journal.discard(id),
    addImport: async (noteId, file) => changed(await store.addPart(noteId, { path: file.path, bytes: file.bytes, duration: 0, source: 'import', status: 'ready', name: file.originalName })),
    isRecording: () => journal.isActive(), isBusy: () => running.size > 0,
    keepPaths: async () => (await store.all()).flatMap(note => note.parts.map(part => part.path)).filter(Boolean),
    suspend: () => { current = null; return journal.suspend(); }, changed,
  });
}

module.exports = { createMeetingService };
