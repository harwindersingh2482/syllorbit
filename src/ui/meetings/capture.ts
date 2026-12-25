import { getSupportedAudioMimeType } from '../../audio/recording';
import { createRecordingWriter, type RecordingWriter } from '../../audio/recording-writer';
import { createMeetingWatch } from '../meeting-watch';
import { stampOf } from '../meeting-tools';

// System audio is not speech from a microphone: echo cancellation would
// remove it as "echo" of the speakers and noise suppression strips music and
// podcast audio, so PC audio is captured unprocessed.
export const PC_AUDIO_CONSTRAINTS = { echoCancellation: false, noiseSuppression: false, autoGainControl: false } as const;
const MIC_AUDIO = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
const LIVE_CHUNK_MS = 20000;
const SAVE_EVERY_MS = 1000;
const TICK_MS = 80;

export type CapturePhase = 'idle' | 'checking' | 'starting' | 'recording' | 'stopping' | 'unsaved';
export type CaptureView = {
  phase: CapturePhase; noteId: string; elapsed: number; offset: number; paused: boolean;
  mic: number; pc: number; computer: boolean; micSilent: boolean; pcSilent: boolean;
  savedSeconds: number; saveProblem: string; lowSpace: boolean;
  live: string[]; liveBehind: boolean;
};
export type CaptureOptions = { microphoneId: string; computer: boolean };
export type LiveClip = (clip: Blob, startedAt: number) => Promise<string[]>;

const IDLE: CaptureView = { phase: 'idle', noteId: '', elapsed: 0, offset: 0, paused: false, mic: 0, pc: 0, computer: false, micSilent: false, pcSilent: false, savedSeconds: 0, saveProblem: '', lowSpace: false, live: [], liveBehind: false };

type Graph = { context: AudioContext; destination: MediaStreamAudioDestinationNode; micGain: GainNode; micMeter: AnalyserNode; pcMeter: AnalyserNode | null };

/**
 * Records one meeting at a time: opens the inputs, shows their levels, sends
 * the sound to disk as it arrives, and drafts live text beside it. The screen
 * only reads its state; closing a view never stops or loses a recording.
 */
export function createMeetingCapture({ onChange, onNotice, onNote, onLimit }: {
  onChange: (view: CaptureView) => void;
  onNotice: (message: string, kind?: 'info' | 'problem') => void;
  onNote: (note: MeetingNote) => void;
  onLimit: () => void;
}) {
  let view: CaptureView = IDLE;
  let generation = 0;
  let mic: MediaStream | null = null;
  let desktop: MediaStream | null = null;
  let graph: Graph | null = null;
  let recorder: MediaRecorder | null = null;
  let writer: RecordingWriter | null = null;
  let recordingId = '';
  let ticker = 0;
  let startedAt: number | null = null, pausedAt: number | null = null;
  let pausedTotal = 0;
  let levels: number[][] = [];
  let liveRecorder: MediaRecorder | null = null;
  let liveTimer = 0;
  let liveBusy = false;
  let microphoneId = '';

  const set = (patch: Partial<CaptureView>) => { view = { ...view, ...patch }; onChange(view); };
  const flow = () => window.flow;

  // Time is read from the audio clock where possible: it stands still while
  // the PC sleeps, exactly like the sound in the file.
  const clock = () => { const at = graph?.context.currentTime; return typeof at === 'number' && Number.isFinite(at) ? at : Date.now() / 1000; };
  const recorded = () => (startedAt === null ? 0 : Math.max(0, (pausedAt ?? clock()) - startedAt - pausedTotal));

  const micRequest = (id: string) => ({ audio: id ? { deviceId: { exact: id }, ...MIC_AUDIO } : { ...MIC_AUDIO } });

  const halt = (stream: MediaStream | null) => stream?.getTracks().forEach(track => { track.onended = null; track.stop(); });

  function release() {
    generation += 1;
    stopLive();
    window.clearInterval(ticker); ticker = 0;
    halt(mic); halt(desktop);
    mic = null; desktop = null;
    const context = graph?.context; graph = null;
    if (context && context.state !== 'closed') void context.close().catch(() => undefined);
    void flow().enableMeetingCapture(false).catch(() => undefined);
    void flow().setRecordingLevel(0).catch(() => undefined);
  }

  // Opens the inputs and builds the mixing graph. Each stream is stored as soon
  // as it arrives, so a refusal by the other one cannot leave it running.
  async function open(options: CaptureOptions) {
    const mine = ++generation;
    microphoneId = options.microphoneId;
    await flow().enableMeetingCapture(options.computer);
    const wantDesktop = options.computer ? navigator.mediaDevices.getDisplayMedia({ audio: { ...PC_AUDIO_CONSTRAINTS }, video: true }).then(stream => { if (mine === generation) desktop = stream; else halt(stream); }) : Promise.resolve();
    const wantMic = navigator.mediaDevices.getUserMedia(micRequest(options.microphoneId)).then(stream => { if (mine === generation) mic = stream; else halt(stream); });
    const results = await Promise.allSettled([wantDesktop, wantMic]);
    const refused = results.find((item): item is PromiseRejectedResult => item.status === 'rejected');
    // Another choice was made while a permission prompt was open.
    if (mine !== generation) return false;
    if (refused) { release(); throw refused.reason; }
    if (!mic!.getAudioTracks().some(track => track.readyState === 'live')) { release(); throw new Error('The selected microphone has no live audio track'); }
    desktop?.getVideoTracks().forEach(track => track.stop());
    for (const track of desktop?.getAudioTracks() || []) if (typeof track.applyConstraints === 'function') await track.applyConstraints({ ...PC_AUDIO_CONSTRAINTS }).catch(() => undefined);
    const context = new AudioContext();
    // Permission prompts can consume the click's user activation, leaving the
    // context suspended; a suspended graph records pure silence.
    if (context.state === 'suspended' && typeof context.resume === 'function') await context.resume().catch(() => undefined);
    const destination = context.createMediaStreamDestination();
    const micGain = context.createGain(); micGain.gain.value = 0.82;
    // The destination has no outputs, so the meters listen to the gain nodes.
    const micMeter = context.createAnalyser(); micMeter.fftSize = 512;
    context.createMediaStreamSource(mic!).connect(micGain); micGain.connect(destination); micGain.connect(micMeter);
    let pcMeter: AnalyserNode | null = null;
    if (desktop?.getAudioTracks().length) {
      const pcGain = context.createGain(); pcGain.gain.value = 1;
      pcMeter = context.createAnalyser(); pcMeter.fftSize = 512;
      context.createMediaStreamSource(desktop).connect(pcGain); pcGain.connect(destination); pcGain.connect(pcMeter);
    }
    graph = { context, destination, micGain, micMeter, pcMeter };
    watchTracks();
    startTicker();
    set({ computer: Boolean(pcMeter), mic: 0, pc: 0, micSilent: false, pcSilent: false });
    return true;
  }

  function watchTracks() {
    mic?.getAudioTracks().forEach(track => { track.onended = () => { void microphoneLost(); }; });
    desktop?.getAudioTracks().forEach(track => { track.onended = () => {
      if (view.phase !== 'recording') return;
      set({ computer: false, pcSilent: false });
      gap('Computer sound stopped');
      onNotice('Computer sound stopped. Your microphone is still being recorded.', 'problem');
    }; });
  }

  // A headset that disconnects should not end the meeting: another microphone
  // takes over where possible, and the change is marked in the recording.
  async function microphoneLost() {
    if (view.phase !== 'recording') return;
    gap('Microphone disconnected');
    if (await switchMicrophone('')) { onNotice('Your microphone was disconnected. Recording continues with the default microphone.', 'problem'); return; }
    if (view.computer) onNotice('Your microphone was disconnected. Only computer sound is being recorded now.', 'problem');
    else { onNotice('Your microphone was disconnected. The recording was stopped and saved.', 'problem'); onLimit(); }
  }

  async function switchMicrophone(id: string) {
    if (!graph) return false;
    try {
      const next = await navigator.mediaDevices.getUserMedia(micRequest(id));
      if (!graph) { next.getTracks().forEach(track => track.stop()); return false; }
      mic?.getTracks().forEach(track => { track.onended = null; track.stop(); });
      mic = next; microphoneId = id;
      graph.context.createMediaStreamSource(next).connect(graph.micGain);
      watchTracks();
      set({ micSilent: false });
      return true;
    } catch { return false; }
  }

  function gap(reason: string, seconds?: number) {
    if (recordingId) void flow().noteMeetingGap({ recordingId, at: recorded(), reason, ...(seconds ? { seconds } : {}) }).catch(() => undefined);
  }

  function startTicker() {
    const buffer = new Float32Array(graph!.micMeter.fftSize);
    const loudness = (node: AnalyserNode) => { node.getFloatTimeDomainData(buffer); let sum = 0; for (const sample of buffer) sum += sample * sample; return Math.sqrt(sum / buffer.length); };
    const watch = createMeetingWatch();
    let ticks = 0, pcHeard = false, wall = Date.now(), sample = clock();
    window.clearInterval(ticker);
    ticker = window.setInterval(() => {
      if (!graph) return;
      const rawMic = loudness(graph.micMeter), micLevel = Math.min(1, rawMic * 7), pcLevel = graph.pcMeter && view.computer ? Math.min(1, loudness(graph.pcMeter) * 7) : 0;
      if (pcLevel > 0.02) pcHeard = true;
      ticks += 1;
      if (ticks % 2 === 0) set({ mic: micLevel, pc: pcLevel, pcSilent: view.computer && !pcHeard && ticks > 100, ...(view.phase === 'recording' && pausedAt === null ? { elapsed: Math.floor(recorded()) } : {}) });
      const nowWall = Date.now(), nowSample = clock();
      const slept = (nowWall - wall) / 1000 - (nowSample - sample);
      wall = nowWall; sample = nowSample;
      if (view.phase !== 'recording') return;
      if (slept > 5) { gap('The PC was asleep', Math.round(slept)); onNotice(`The PC was asleep for ${stampOf(slept)}. That time is not in the recording.`, 'problem'); void graph.context.resume?.().catch(() => undefined); }
      if (pausedAt === null && view.computer && ticks % 3 === 0) levels.push([Math.round(recorded() * 10) / 10, Math.round(micLevel * 1000) / 1000, Math.round(pcLevel * 1000) / 1000]);
      void flow().setRecordingLevel(Math.max(micLevel, pcLevel)).catch(() => undefined);
      for (const notice of watch.tick({ seconds: recorded(), mic: micLevel, pc: pcLevel, rawMic, paused: pausedAt !== null })) {
        void flow().meetingNotice?.(notice).catch(() => undefined);
        if (notice === 'limit') { onNotice('The 4-hour limit was reached. The recording was saved.'); onLimit(); }
      }
      if (ticks % 12 === 0) set({ micSilent: watch.isMicSilent() });
    }, TICK_MS);
  }

  // ---- Live draft --------------------------------------------------------------
  function stopLive() {
    window.clearTimeout(liveTimer); liveTimer = 0;
    const live = liveRecorder; liveRecorder = null;
    if (live && live.state !== 'inactive') { live.onstop = null; try { live.stop(); } catch { /* already stopped */ } }
  }

  // A second recorder cuts the same sound into short clips that a small local
  // model reads while you listen. The final transcript is made from the full
  // recording, so a skipped clip costs nothing but is still shown as skipped.
  function startLive(transcribe: LiveClip, mimeType: string) {
    const mine = generation;
    const run = () => {
      if (mine !== generation || view.phase !== 'recording' || !graph) return;
      let live: MediaRecorder;
      try { live = new MediaRecorder(graph.destination.stream, { mimeType, audioBitsPerSecond: 32000 }); } catch { return; }
      const parts: Blob[] = [];
      const from = recorded();
      live.ondataavailable = event => { if (event.data.size) parts.push(event.data); };
      live.onstop = () => { void readClip(new Blob(parts, { type: mimeType }), from, transcribe, mine); run(); };
      liveRecorder = live;
      live.start();
      if (pausedAt !== null) { try { live.pause(); } catch { /* ignore */ } }
      liveTimer = window.setTimeout(() => { if (live.state !== 'inactive') live.stop(); }, LIVE_CHUNK_MS);
    };
    run();
  }

  async function readClip(clip: Blob, from: number, transcribe: LiveClip, mine: number) {
    if (clip.size < 4000) return;
    const add = (lines: string[], liveBehind: boolean) => { if (mine === generation) set({ live: [...view.live, ...lines].slice(-300), liveBehind }); };
    if (liveBusy) { add([`[${stampOf(view.offset + from)}] … not shown live; it is in the recording`], true); return; }
    liveBusy = true;
    try { add(await transcribe(clip, view.offset + from), false); }
    catch { if (mine === generation) set({ liveBehind: true }); }
    finally { liveBusy = false; }
  }

  // ---- Commands ------------------------------------------------------------------
  /** Opens the inputs and shows their levels. Nothing is kept. */
  async function check(options: CaptureOptions) {
    if (!['idle', 'checking'].includes(view.phase)) return;
    if (graph || mic || desktop) release();
    set({ ...IDLE, phase: 'checking' });
    await open(options);
  }

  function stopCheck() { if (view.phase === 'checking') { release(); set(IDLE); } }

  async function start({ noteId = '', title = '', options, live }: { noteId?: string; title?: string; options: CaptureOptions; live?: LiveClip | null }) {
    if (!['idle', 'checking'].includes(view.phase)) return null;
    const ready = view.phase === 'checking' && graph && mic?.getAudioTracks().some(track => track.readyState === 'live') && microphoneId === options.microphoneId && Boolean(desktop) === options.computer;
    set({ ...IDLE, computer: view.computer, phase: 'starting' });
    try {
      if (!ready) { if (graph || mic || desktop) release(); if (!(await open(options))) return null; }
      const mine = generation;
      const mimeType = getSupportedAudioMimeType();
      if (!mimeType) throw new Error('This audio format is not supported by the recorder');
      const begun = await flow().startMeetingRecording({ noteId, title, mimeType, inputs: { microphone: true, computer: view.computer } });
      if (mine !== generation || !graph) { await flow().cancelMeetingRecording(begun.recordingId).catch(() => undefined); return null; }
      recordingId = begun.recordingId;
      onNote(begun.note);
      const file = begun.recordingId;
      levels = [];
      let announced = false;
      writer = createRecordingWriter({
        send: piece => flow().appendMeetingAudio({ recordingId: file, ...piece }),
        onState: state => {
          // Recording is announced only once sound has really reached the disk.
          if (!announced && state.savedSeconds > 0) { announced = true; void flow().setMeetingRecording?.(true).catch(() => undefined); }
          set({ savedSeconds: state.savedSeconds, saveProblem: state.problem, lowSpace: state.low });
        },
      });
      // 32 kbps Opus keeps speech clear while an hour of audio stays ~14 MB,
      // well inside cloud speech-to-text upload limits.
      const active = new MediaRecorder(graph.destination.stream, { mimeType, audioBitsPerSecond: 32000 });
      recorder = active;
      active.ondataavailable = event => { if (event.data.size) writer?.push(event.data, recorded(), levels.splice(0)); };
      active.onerror = () => { onNotice('Sound recording failed. What was recorded so far is being saved.', 'problem'); onLimit(); };
      startedAt = clock(); pausedAt = null; pausedTotal = 0;
      active.start(SAVE_EVERY_MS);
      void flow().setIndicatorState('hidden', { muteSystemAudio: false }).catch(() => undefined);
      set({ phase: 'recording', noteId: begun.note.id, offset: begun.start, elapsed: 0, lowSpace: begun.low });
      if (live) startLive(live, mimeType);
      return begun.note;
    } catch (error) {
      release(); recorder = null; startedAt = null; writer?.close(); writer = null; rest();
      if (recordingId) { await flow().cancelMeetingRecording(recordingId).then(note => { if (note) onNote(note); }).catch(() => undefined); recordingId = ''; }
      void flow().setMeetingRecording?.(false).catch(() => undefined);
      throw error;
    }
  }

  function togglePause() {
    if (!recorder || view.phase !== 'recording') return;
    if (recorder.state === 'recording') { recorder.pause(); if (liveRecorder?.state === 'recording') liveRecorder.pause(); pausedAt = clock(); set({ paused: true }); }
    else if (recorder.state === 'paused') { recorder.resume(); if (liveRecorder?.state === 'paused') liveRecorder.resume(); pausedTotal += clock() - (pausedAt ?? clock()); pausedAt = null; set({ paused: false }); }
  }

  /** Where in the meeting we are now, for marks. */
  const position = () => Math.floor(view.offset + recorded());

  const rest = () => { set(IDLE); void flow().setIndicatorState('resting', { muteSystemAudio: false }).catch(() => undefined); };

  async function settle(seconds: number) {
    const done = await flow().finishMeetingRecording(recordingId, seconds);
    writer?.close(); writer = null; recordingId = '';
    void flow().setMeetingRecording?.(false).catch(() => undefined);
    onNote(done.note);
    rest();
    return done;
  }

  let finalSeconds = 0;
  async function stop() {
    if (view.phase !== 'recording' || !recorder) return null;
    const active = recorder; recorder = null;
    if (pausedAt !== null) { pausedTotal += clock() - pausedAt; pausedAt = null; }
    finalSeconds = recorded();
    set({ phase: 'stopping', live: view.live });
    if (active.state !== 'inactive') await new Promise<void>(resolve => { active.onstop = () => resolve(); try { active.stop(); } catch { resolve(); } });
    release(); startedAt = null;
    return finishSaving();
  }

  /** Waits for the last sound to reach the disk. Also used by "Try again". */
  async function finishSaving() {
    set({ phase: 'stopping' });
    if (!(await writer!.flush())) { set({ phase: 'unsaved' }); return null; }
    if (!writer!.state().savedSeconds) {
      const note = await flow().cancelMeetingRecording(recordingId).catch(() => null);
      writer!.close(); writer = null; recordingId = '';
      void flow().setMeetingRecording?.(false).catch(() => undefined);
      if (note) onNote(note);
      rest();
      throw new Error('No sound was captured, so there is nothing to transcribe. Your notes are saved.');
    }
    return settle(finalSeconds);
  }

  /** The disk stayed full: keep what was saved and mark what is missing. */
  async function keepSaved() {
    if (view.phase !== 'unsaved' || !writer) return null;
    const saved = writer.state().savedSeconds;
    if (!saved) return null;
    await flow().noteMeetingGap({ recordingId, at: saved, reason: 'The end could not be saved', seconds: Math.max(0, Math.round(finalSeconds - saved)) }).catch(() => undefined);
    return settle(saved);
  }

  /** Leaving the app or the page: the sound already on disk stays recoverable. */
  function dispose() {
    if (recorder && recorder.state !== 'inactive') { recorder.ondataavailable = null; try { recorder.stop(); } catch { /* already stopped */ } }
    recorder = null; writer?.close(); release();
    if (recordingId) void flow().setMeetingRecording?.(false).catch(() => undefined);
  }

  /** Stops before recording began (a permission prompt is still open). */
  function cancelStart() { if (view.phase === 'starting') { release(); set(IDLE); } }

  return { check, stopCheck, start, cancelStart, stop, togglePause, position, switchMicrophone, finishSaving, keepSaved, dispose, view: () => view };
}

export type MeetingCapture = ReturnType<typeof createMeetingCapture>;
