import { vi } from 'vitest';

// An in-memory stand-in for the meeting calls of the preload bridge, plus
// fake audio devices, for tests that render the Meetings screen.
export const emptyNote = (patch: Partial<MeetingNote> = {}): MeetingNote => ({
  id: 'note-1', title: 'Project sync', createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', status: 'draft', durationSeconds: 0, recordingPath: '', model: '', language: '', transcript: '', thoughts: '', summary: '', summaryType: 'concise', chat: [],
  parts: [], segments: [], highlights: [], actions: [], claims: [], stages: {}, speakers: {}, history: [], ...patch,
});
export const part = (sequence: number, start: number, end: number, patch: Partial<MeetingPart> = {}): MeetingPart => ({ id: `part-${sequence}`, sequence, source: 'capture', start, end, path: `C:/rec/${sequence}.webm`, status: 'ready', gaps: [], ...patch });
export const line = (id: string, partId: string, start: number, text: string, patch: Partial<MeetingSegment> = {}): MeetingSegment => ({ id, partId, start, end: start + 4, text, ...patch });

export function meetingFlow(initial: MeetingNote[] = [], transcribed: Partial<MeetingNote> = {}) {
  const notes = new Map(initial.map(note => [note.id, note]));
  const row = (note: MeetingNote): MeetingRow => ({ id: note.id, title: note.title, createdAt: note.createdAt, updatedAt: note.updatedAt, status: note.status, durationSeconds: note.durationSeconds, language: note.language, template: 'general', openTasks: 0, taskCount: 0, hasTranscript: Boolean(note.transcript), hasAudio: false, audioDeleted: false, preview: '' });
  const put = (note: MeetingNote) => { notes.set(note.id, note); return note; };
  const change = (id: string, patch: Partial<MeetingNote>) => put({ ...notes.get(id)!, ...patch });
  let recorded = '';
  const events: ((event: MeetingEvent) => void)[] = [];
  const flow = {
    listMeetings: vi.fn(async () => ({ notes: [...notes.values()].map(row), total: notes.size, offset: 0 })),
    getMeetingNote: vi.fn(async (id: string) => notes.get(id) || null),
    searchMeetings: vi.fn(async (): Promise<{ hits: MeetingHit[]; total: number; exact: boolean }> => ({ hits: [], total: 0, exact: false })),
    createMeetingNote: vi.fn(async (title: string) => put(emptyNote({ id: `note-${notes.size + 1}`, title }))),
    updateMeetingNote: vi.fn(async (id: string, patch: Partial<MeetingNote>) => change(id, patch)),
    editMeetingTranscript: vi.fn(async (id: string) => notes.get(id)!),
    deleteMeetingNote: vi.fn(async (id: string) => ({ deleted: notes.delete(id) })), deleteMeetingAudio: vi.fn(async (id: string) => notes.get(id)!),
    startMeetingRecording: vi.fn(async ({ noteId }: { noteId?: string }) => { const note = noteId ? notes.get(noteId)! : put(emptyNote({ id: `note-${notes.size + 1}`, title: 'Meeting' })); recorded = note.id; return { note: change(note.id, { status: 'recording' }), recordingId: 'rec-1', start: note.durationSeconds, low: false }; }),
    appendMeetingAudio: vi.fn(async ({ sequence, seconds }: { sequence: number; seconds: number; bytes: ArrayBuffer }) => ({ sequence, seconds: Math.max(seconds, 0.1), low: false })),
    noteMeetingGap: vi.fn(async () => ({})), markMeeting: vi.fn(async (id: string, at: number, label = '') => change(id, { highlights: [...(notes.get(id)!.highlights || []), { at, label }] })),
    finishMeetingRecording: vi.fn(async (_id: string, seconds: number) => ({ note: change(recorded, { status: 'ready', parts: [part(1, 0, Math.max(1, seconds))] }), partId: 'part-1' })),
    cancelMeetingRecording: vi.fn(async () => (notes.has(recorded) ? change(recorded, { status: 'draft' }) : null)),
    pendingMeetings: vi.fn(async (): Promise<MeetingPending[]> => []), recoverMeeting: vi.fn(async (_id: string) => ({ note: notes.get('note-1')!, partId: 'part-1' })), discardPendingMeeting: vi.fn(async () => ({})), exportPendingMeeting: vi.fn(async () => ({ exported: true })),
    meetingAudio: vi.fn(async (): Promise<MeetingAudioReply> => ({ available: true, partId: 'part-1', sequence: 1, local: 0, start: 0, end: 10, approximate: false, extension: 'webm', bytes: new Uint8Array([1]) })),
    processMeeting: vi.fn(async ({ id }: MeetingProcessRequest) => ({ note: change(id, { status: 'ready', stages: { transcript: { state: 'ready' } }, ...transcribed }), ok: true, message: 'Transcript ready.' })),
    askMeetingNote: vi.fn(async (): Promise<MeetingAnswer> => ({ text: 'Yes.' })), askAllMeetings: vi.fn(async (): Promise<MeetingAnswer> => ({ text: 'Yes.' })), meetingFollowUp: vi.fn(), translateMeetingSummary: vi.fn(), importMeetingFile: vi.fn(async () => ({ imported: false })),
    previewMeetingShare: vi.fn(async (_id: string, include: MeetingShareInclude = {}) => ({ text: '# Shared', empty: false, warnings: [], sections: [{ id: 'summary' as const, label: 'Summary', included: include.summary !== false, private: false, available: true }, { id: 'thoughts' as const, label: 'My notes', included: include.thoughts === true, private: true, available: true }] })),
    exportMeetingNote: vi.fn(async () => ({ exported: true, name: 'Meeting.md' })), copyText: vi.fn(async () => ({ copied: true })),
    onMeetingEvent: vi.fn((callback: (event: MeetingEvent) => void) => { events.push(callback); return () => undefined; }), onMeetingMark: vi.fn(() => () => undefined), onMeetingCommand: vi.fn(() => () => undefined),
    enableMeetingCapture: vi.fn(async (enabled: boolean) => ({ enabled })), pauseShortcutsForMeeting: vi.fn(async (paused: boolean) => ({ paused })), setMeetingRecording: vi.fn(async (active: boolean) => ({ active })), meetingNotice: vi.fn(async () => ({ shown: true })),
    setRecordingLevel: vi.fn(async (level: number) => ({ level })), setIndicatorState: vi.fn(async (state: string) => ({ state })), onTranscriptionProgress: vi.fn(() => () => undefined),
    saveRecording: vi.fn(async () => ({ saved: true, path: 'C:/rec/live.webm', bytes: 1 })), deleteRecording: vi.fn(async () => ({ deleted: true })), transcribe: vi.fn(async () => ({ text: 'live', language: 'en', languageProbability: 1 })),
  };
  return { flow, notes, change, emit: (event: MeetingEvent) => events.forEach(callback => callback(event)) };
}

export class FakeRecorder {
  static latest: FakeRecorder | null = null;
  static isTypeSupported = () => true;
  state = 'inactive';
  mimeType = 'audio/webm;codecs=opus';
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() { FakeRecorder.latest = this; }
  send(size = 5) { this.ondataavailable?.({ data: new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, ...new Array(size).fill(1)])], { type: this.mimeType }) }); }
  start() { this.state = 'recording'; }
  pause() { this.state = 'paused'; }
  resume() { this.state = 'recording'; }
  stop() { this.state = 'inactive'; this.send(); this.onstop?.(); }
}

export function fakeStream(video = false, applied: MediaTrackConstraints[] = []) {
  const track = (kind: string) => ({ kind, readyState: 'live', stop: vi.fn(), onended: null, applyConstraints: vi.fn(async (value: MediaTrackConstraints) => { applied.push(value); }) });
  const tracks = [track('audio'), ...(video ? [track('video')] : [])];
  return { getTracks: () => tracks, getAudioTracks: () => tracks.filter(item => item.kind === 'audio'), getVideoTracks: () => tracks.filter(item => item.kind === 'video') } as unknown as MediaStream;
}

// The PC source plays a loud signal, the microphone a quiet one.
export function fakeAudioContext(levels = { mic: 0.01, pc: 0.1 }) {
  return class {
    state = 'running';
    createMediaStreamDestination() { return { stream: fakeStream(), connect() { throw new Error('no outputs'); } }; }
    createMediaStreamSource(source: MediaStream) { return { pc: source.getVideoTracks().length > 0, connect(target: { pc?: boolean }) { target.pc = this.pc; return target; } }; }
    createGain() { const gain = { gain: { value: 1 }, pc: false, connect(target: { pc?: boolean }) { target.pc = target.pc || gain.pc; return target; } }; return gain; }
    createAnalyser() { const node = { fftSize: 512, pc: false, getFloatTimeDomainData: (values: Float32Array) => values.fill(node.pc ? levels.pc : levels.mic) }; return node; }
    close() { this.state = 'closed'; return Promise.resolve(); }
  };
}

/** Installs the fakes and returns a function that puts everything back. */
export function installAudio(levels?: { mic: number; pc: number }) {
  const originals = { recorder: globalThis.MediaRecorder, context: globalThis.AudioContext, devices: navigator.mediaDevices, arrayBuffer: Blob.prototype.arrayBuffer, create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  const applied: MediaTrackConstraints[] = [];
  const microphone = fakeStream(), desktop = fakeStream(true, applied);
  globalThis.MediaRecorder = FakeRecorder as unknown as typeof MediaRecorder;
  globalThis.AudioContext = fakeAudioContext(levels) as unknown as typeof AudioContext;
  Object.defineProperty(Blob.prototype, 'arrayBuffer', { configurable: true, value: async function (this: Blob) { return new Uint8Array(this.size).buffer; } });
  URL.createObjectURL = vi.fn(() => 'blob:test'); URL.revokeObjectURL = vi.fn();
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn(async () => microphone), getDisplayMedia: vi.fn(async () => desktop), addEventListener: vi.fn(), removeEventListener: vi.fn(), enumerateDevices: vi.fn(async () => []) } });
  return { applied, microphone, desktop, restore() {
    globalThis.MediaRecorder = originals.recorder; globalThis.AudioContext = originals.context; URL.createObjectURL = originals.create; URL.revokeObjectURL = originals.revoke;
    if (originals.arrayBuffer) Object.defineProperty(Blob.prototype, 'arrayBuffer', { configurable: true, value: originals.arrayBuffer });
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: originals.devices });
  } };
}
