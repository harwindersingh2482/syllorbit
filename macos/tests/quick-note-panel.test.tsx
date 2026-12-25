// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MeetingNotesPage from '../src/ui/MeetingNotesPage';
import { emptyNote, meetingFlow } from './support/meeting-flow';

class FakeRecorder {
  static latest: FakeRecorder | null = null;
  static isTypeSupported = () => true;
  state = 'inactive';
  mimeType = 'audio/webm';
  ondataavailable: unknown = null; onstop: unknown = null; onerror: unknown = null;
  constructor() { FakeRecorder.latest = this; }
  start() { this.state = 'recording'; }
  stop() { this.state = 'inactive'; }
}

function stream(audio = true, video = false) {
  const tracks = [...(audio ? [{ kind: 'audio', readyState: 'live', stop: vi.fn(), onended: null }] : []), ...(video ? [{ kind: 'video', readyState: 'live', stop: vi.fn(), onended: null }] : [])];
  return { getTracks: () => tracks, getAudioTracks: () => tracks.filter(track => track.kind === 'audio'), getVideoTracks: () => tracks.filter(track => track.kind === 'video') } as unknown as MediaStream;
}

// Mirrors the real Web Audio graph: a MediaStreamAudioDestinationNode has no
// outputs, so connecting it to anything throws like Chromium does.
const connections: [string, string][] = [];
function realisticAudioContext() {
  const node = (name: string, extra: Record<string, unknown> = {}) => ({ name, ...extra, connect(target: { name: string }) { connections.push([name, target.name]); return target; } });
  return class {
    state = 'running';
    createMediaStreamDestination() { return { name: 'destination', stream: stream(), connect() { throw new DOMException('output index (0) exceeds number of outputs (0)', 'IndexSizeError'); } }; }
    createMediaStreamSource(source: MediaStream) { return node(source.getVideoTracks().length ? 'pc' : 'mic'); }
    createGain() { return node(`gain${connections.length}`, { gain: { value: 1 } }); }
    createAnalyser() { return { name: 'meter', fftSize: 512, getFloatTimeDomainData: (values: Float32Array) => values.fill(0) }; }
    close() { this.state = 'closed'; return Promise.resolve(); }
  };
}

describe('quick note started from the floating bar', () => {
  let root: Root;
  let container: HTMLDivElement;
  let flow: Record<string, ReturnType<typeof vi.fn>>;
  const originals = { recorder: globalThis.MediaRecorder, context: globalThis.AudioContext, devices: navigator.mediaDevices };

  function render(token: number) {
    return act(async () => {
      root.render(<MeetingNotesPage quickStartToken={token} computerSound="on" hidden={false} providerId="" providerName="" model="base" language="auto" vocabulary={[]} microphoneId="" downloadedModels={['base']} onRecordingChange={vi.fn()} onMessage={vi.fn()} />);
      await new Promise(resolve => setTimeout(resolve, 5));
    });
  }

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    connections.length = 0;
    globalThis.MediaRecorder = FakeRecorder as unknown as typeof MediaRecorder;
    globalThis.AudioContext = realisticAudioContext() as unknown as typeof AudioContext;
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn(async () => stream()), getDisplayMedia: vi.fn(async () => stream(true, true)) } });
    flow = meetingFlow([emptyNote({ id: 'old', title: 'Earlier meeting' })]).flow as unknown as typeof flow;
    Object.assign(window, { flow });
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    globalThis.MediaRecorder = originals.recorder;
    globalThis.AudioContext = originals.context;
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: originals.devices });
  });

  it('does nothing until the bar asks for a note', async () => {
    await render(0);
    expect(flow.startMeetingRecording).not.toHaveBeenCalled();
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
  });

  it('creates a new note and starts recording it without reusing the selected note', async () => {
    await render(1);
    expect(flow.startMeetingRecording).toHaveBeenCalledOnce();
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledOnce();
    expect(navigator.mediaDevices.getDisplayMedia).toHaveBeenCalledOnce();
    expect(FakeRecorder.latest?.state).toBe('recording');
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(flow.startMeetingRecording).toHaveBeenCalledWith(expect.objectContaining({ noteId: '' }));
    expect(container.querySelector('[aria-label="Recording now"]')).not.toBeNull();
  });

  it('feeds the level meter from the gain nodes, never from the recording destination', async () => {
    await render(1);
    expect(connections.some(([from]) => from === 'destination')).toBe(false);
    expect(connections.filter(([, to]) => to === 'meter')).toHaveLength(2);
    expect(connections.filter(([, to]) => to === 'destination')).toHaveLength(2);
  });

  it('does not start a second recording while one is already running', async () => {
    await render(1);
    await render(2);
    expect(flow.startMeetingRecording).toHaveBeenCalledOnce();
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledOnce();
  });
});
