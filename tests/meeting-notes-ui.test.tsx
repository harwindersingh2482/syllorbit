// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MeetingNotesPage, { PC_AUDIO_CONSTRAINTS } from '../src/ui/MeetingNotesPage';
import { emptyNote, FakeRecorder, installAudio, line, meetingFlow, part } from './support/meeting-flow';

type Page = React.ComponentProps<typeof MeetingNotesPage>;
let root: Root;
let container: HTMLDivElement;
let audio: ReturnType<typeof installAudio>;
let props: Page;
const messages: string[] = [];
const wait = (ms = 0) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
const button = (label: string) => Array.from(container.querySelectorAll('button')).find(item => item.textContent === label || item.getAttribute('aria-label') === label)!;
const click = async (label: string, ms = 0) => { expect(button(label), label).toBeDefined(); await act(async () => { button(label).click(); await new Promise(resolve => setTimeout(resolve, ms)); }); };
const type = async (element: HTMLTextAreaElement | HTMLInputElement, value: string) => act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')!.set!.call(element, value); element.dispatchEvent(new Event('input', { bubbles: true })); });
async function render(flow: object, patch: Partial<Page> = {}) {
  Object.assign(window, { flow });
  props = { hidden: false, providerId: '', providerName: '', model: 'base', language: 'auto', vocabulary: [], microphoneId: 'mic-1', downloadedModels: ['base'], liveTranscript: false, onRecordingChange: vi.fn(), onMessage: message => { messages.push(message); }, ...patch };
  await act(async () => { root.render(<MeetingNotesPage {...props}/>); await new Promise(resolve => setTimeout(resolve, 0)); });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  messages.length = 0;
  audio = installAudio();
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => { root.unmount(); }); container.remove(); audio.restore(); vi.restoreAllMocks(); });

describe('recording a meeting', () => {
  const spoken = { transcript: '[00:00] We will review the launch plan.', language: 'pa', segments: [line('s1', 'part-1', 0, 'We will review the launch plan.')] };

  it('checks the inputs first, records only what was chosen, and processes the result', async () => {
    const { flow } = meetingFlow([], spoken);
    await render(flow);
    await click('Record meeting');
    expect(container.textContent).toContain('Tell everyone that you are recording');
    expect(container.textContent).toContain('Written down on this computer.');
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledOnce();
    expect(navigator.mediaDevices.getDisplayMedia).not.toHaveBeenCalled();
    expect(flow.startMeetingRecording).not.toHaveBeenCalled();
    await click('Start recording');
    expect(flow.startMeetingRecording).toHaveBeenCalledWith(expect.objectContaining({ inputs: { microphone: true, computer: false } }));
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledOnce();
    expect(container.textContent).toContain('Waiting for the first sound to be saved');
    expect(flow.setMeetingRecording).not.toHaveBeenCalled();
    await act(async () => { FakeRecorder.latest!.send(); await new Promise(resolve => setTimeout(resolve, 5)); });
    expect(flow.setMeetingRecording).toHaveBeenCalledWith(true);
    expect(container.textContent).toContain('Saved through 00:00');
    await click('Stop', 20);
    expect(flow.finishMeetingRecording).toHaveBeenCalledOnce();
    expect(flow.processMeeting).toHaveBeenCalledWith(expect.objectContaining({ id: 'note-1', language: 'auto' }));
    expect(container.textContent).toContain('We will review the launch plan.');
    expect(container.textContent).toContain('Transcript language: Punjabi');
    expect(audio.microphone.getTracks()[0].stop).toHaveBeenCalled();
    expect(flow.enableMeetingCapture).toHaveBeenLastCalledWith(false);
  });

  it('asks an upgraded profile to confirm computer sound and remembers the answer', async () => {
    const { flow } = meetingFlow();
    const onComputerSound = vi.fn();
    await render(flow, { computerSound: 'ask', onComputerSound });
    await click('Record meeting');
    expect(container.textContent).toContain('Your earlier version always recorded computer sound');
    expect(navigator.mediaDevices.getDisplayMedia).toHaveBeenCalledWith({ audio: PC_AUDIO_CONSTRAINTS, video: true });
    expect(audio.applied).toContainEqual(PC_AUDIO_CONSTRAINTS);
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledWith({ audio: expect.objectContaining({ echoCancellation: true }) });
    await click('Start recording', 250);
    expect(onComputerSound).toHaveBeenCalledWith('on');
    const widths = Array.from(container.querySelectorAll('[aria-label="Live audio levels"] i')).map(bar => parseInt((bar as HTMLElement).style.width, 10));
    expect(widths[1]).toBeGreaterThan(widths[0]);
  });

  it('uses the saved language until another one is chosen for this recording', async () => {
    const { flow } = meetingFlow([], spoken);
    await render(flow, { language: 'hi' });
    await click('Record meeting');
    const select = container.querySelector('select[aria-label="Recording language"]') as HTMLSelectElement;
    expect(select.value).toBe('hi');
    await act(async () => { select.value = 'pa'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    await click('Start recording'); await click('Stop', 20);
    expect(flow.processMeeting).toHaveBeenCalledWith(expect.objectContaining({ language: 'pa' }));
  });

  it('keeps the recording open when the disk is full and can keep the saved part', async () => {
    const { flow } = meetingFlow([], spoken);
    await render(flow, { quickStartToken: 1 });
    await wait(5);
    await act(async () => { FakeRecorder.latest!.send(); await new Promise(resolve => setTimeout(resolve, 5)); });
    flow.appendMeetingAudio.mockRejectedValue(new Error('The disk is full, so new audio cannot be saved.'));
    await act(async () => { FakeRecorder.latest!.send(); await new Promise(resolve => setTimeout(resolve, 5)); });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('The disk is full');
    expect(container.textContent).toContain('Saved through 00:00');
    expect(flow.finishMeetingRecording).not.toHaveBeenCalled();
  });

  it('starts at once from the floating bar', async () => {
    const { flow } = meetingFlow();
    await render(flow, { quickStartToken: 1 });
    await wait(5);
    expect(flow.startMeetingRecording).toHaveBeenCalledOnce();
    expect(FakeRecorder.latest?.state).toBe('recording');
  });

  it('releases computer sound and creates nothing when the microphone is refused', async () => {
    const { flow } = meetingFlow();
    (navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('Permission denied'));
    await render(flow, { quickStartToken: 1, computerSound: 'on' });
    await wait(5);
    expect(audio.desktop.getTracks().every(track => (track.stop as ReturnType<typeof vi.fn>).mock.calls.length > 0)).toBe(true);
    expect(flow.enableMeetingCapture).toHaveBeenLastCalledWith(false);
    expect(flow.startMeetingRecording).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Allow microphone and screen/audio capture');
  });

  it('continues with another microphone when one is disconnected and marks the gap', async () => {
    const { flow } = meetingFlow();
    await render(flow, { quickStartToken: 1 });
    await wait(5);
    await act(async () => { audio.microphone.getAudioTracks()[0].onended!(new Event('ended')); await new Promise(resolve => setTimeout(resolve, 5)); });
    expect(flow.noteMeetingGap).toHaveBeenCalledWith(expect.objectContaining({ reason: 'Microphone disconnected' }));
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenLastCalledWith({ audio: expect.not.objectContaining({ deviceId: expect.anything() }) });
    expect(FakeRecorder.latest?.state).toBe('recording');
    expect(messages.at(-1)).toContain('Recording continues with the default microphone');
  });

  it('says so when a step failed instead of calling the notes ready', async () => {
    const { flow, change } = meetingFlow([emptyNote({ parts: [part(1, 0, 60)] })]);
    flow.processMeeting.mockImplementation(async ({ id }) => ({ ok: false, message: 'Your transcript is saved. The recap did not finish. You can try again.', note: change(id, { ...spoken, stages: { transcript: { state: 'ready' }, recap: { state: 'failed', message: 'The provider is busy' } } }) }));
    await render(flow, { providerId: 'p', providerName: 'Claude' });
    await act(async () => { (container.querySelector('.meeting-note-item') as HTMLButtonElement).click(); await new Promise(resolve => setTimeout(resolve, 5)); });
    await click('Transcript'); await click('Transcribe', 5);
    expect(messages.join(' ')).not.toContain('are ready');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('The recap did not finish');
    expect(container.textContent).toContain('The provider is busy');
    await click('Try again', 5);
    expect(flow.processMeeting).toHaveBeenLastCalledWith(expect.objectContaining({ steps: ['recap'] }));
  });
});

describe('reading and correcting a meeting', () => {
  const continued = () => emptyNote({
    transcript: 'x', durationSeconds: 1500, thoughts: 'Mine', summary: 'We launch Friday.',
    parts: [part(1, 0, 1200), part(2, 1200, 1500, { gaps: [{ at: 60, reason: 'Paused', seconds: 30 }] })],
    segments: [line('a', 'part-1', 180, 'First recording', { speaker: 'Microphone' }), line('b', 'part-2', 1320, 'The launch is Friday', { speaker: 'Computer' })],
    claims: [{ id: 'c1', kind: 'decision', text: 'Launch on Friday', status: 'confirmed', segmentIds: ['b'] }, { id: 'c2', kind: 'proposal', text: 'Announce on Monday', status: 'conditional', condition: 'if approval comes', segmentIds: ['a'] }],
    actions: [{ id: 't1', text: 'Update the brief', owner: 'Mira', due: '', done: false, segmentIds: ['a'] }],
  });
  const openNote = async (flow: object, patch: Partial<Page> = {}) => { await render(flow, patch); await act(async () => { (container.querySelector('.meeting-note-item') as HTMLButtonElement).click(); await new Promise(resolve => setTimeout(resolve, 5)); }); };

  it('opens on the overview, and a time shows the quote and plays the right recording', async () => {
    const { flow } = meetingFlow([continued()]);
    flow.meetingAudio.mockResolvedValue({ available: true, partId: 'part-2', sequence: 2, local: 120, start: 1200, end: 1500, approximate: false, extension: 'webm', bytes: new Uint8Array([1]) });
    await openNote(flow);
    expect(container.querySelector('[aria-label="Decided"]')?.textContent).toContain('Launch on Friday');
    expect(container.querySelector('[aria-label="Open"]')?.textContent).toContain('Only if approval comes');
    expect(container.querySelector('[aria-label="Next steps"]')?.textContent).toContain('Mira · No date given');
    await act(async () => { (container.querySelector('[aria-label="Decided"] .moment-link') as HTMLButtonElement).click(); });
    expect(container.querySelector('[aria-label="What was said"]')?.textContent).toContain('The launch is Friday');
    await click('Play', 5);
    expect(flow.meetingAudio).toHaveBeenCalledWith({ id: 'note-1', at: 1320 });
    const player = container.querySelector('audio')!;
    player.play = vi.fn(async () => undefined);
    await act(async () => { player.dispatchEvent(new Event('loadedmetadata')); });
    expect(player.currentTime).toBe(120);
  });

  it('shows where each recording begins and explains audio that is gone', async () => {
    const note = continued(); note.parts![0] = { ...note.parts![0], path: '', status: 'missing' };
    const { flow } = meetingFlow([note]);
    await openNote(flow); await click('Transcript');
    expect(container.textContent).toContain('audio not available');
    expect(container.textContent).toContain('21:00: Paused (00:30 missing)');
    expect(container.textContent).toContain('Recording 2 starts here');
    const stamps = Array.from(container.querySelectorAll('.transcript-stamp')) as HTMLButtonElement[];
    expect(stamps.map(item => [item.textContent, item.disabled])).toEqual([['03:00', true], ['22:00', false]]);
    await act(async () => { (container.querySelectorAll('.transcript-edit')[1] as HTMLButtonElement).click(); });
    await type(container.querySelector('[aria-label="Correct this line"]')!, 'The launch is on Friday');
    await click('Save', 5);
    expect(flow.editMeetingTranscript).toHaveBeenCalledWith('note-1', { type: 'text', segmentId: 'b', text: 'The launch is on Friday' });
  });

  it('saves typed notes at once when another meeting is opened', async () => {
    const { flow } = meetingFlow([emptyNote(), emptyNote({ id: 'note-2', title: 'Other' })]);
    await openNote(flow);
    await type(container.querySelector('#meeting-thoughts')!, 'Ask about the budget');
    expect(flow.updateMeetingNote).not.toHaveBeenCalled();
    await act(async () => { (container.querySelectorAll('.meeting-note-item')[1] as HTMLButtonElement).click(); await new Promise(resolve => setTimeout(resolve, 5)); });
    expect(flow.updateMeetingNote).toHaveBeenCalledWith('note-1', { thoughts: 'Ask about the budget' });
    expect((container.querySelector('#meeting-thoughts') as HTMLTextAreaElement).value).toBe('');
  });

  it('saves typed notes when the window goes away, and keeps trying after a failure', async () => {
    const { flow } = meetingFlow([emptyNote()]);
    await openNote(flow);
    flow.updateMeetingNote.mockRejectedValueOnce(new Error('the file is locked'));
    await type(container.querySelector('#meeting-thoughts')!, 'Important');
    await act(async () => { window.dispatchEvent(new Event('pagehide')); await new Promise(resolve => setTimeout(resolve, 5)); });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('not saved yet');
    await act(async () => { window.dispatchEvent(new Event('pagehide')); await new Promise(resolve => setTimeout(resolve, 5)); });
    expect(flow.updateMeetingNote).toHaveBeenCalledTimes(2);
  });

  it('shares without private parts unless they are chosen', async () => {
    const { flow } = meetingFlow([continued()]);
    await openNote(flow); await click('Share', 5);
    expect(flow.previewMeetingShare).toHaveBeenLastCalledWith('note-1', {});
    const boxes = Array.from(container.querySelectorAll('.meeting-share input')) as HTMLInputElement[];
    expect(boxes.map(box => box.checked)).toEqual([true, false]);
    await act(async () => { boxes[1].click(); await new Promise(resolve => setTimeout(resolve, 5)); });
    expect(container.textContent).toContain('Private material is included');
    await click('Save summary', 5);
    expect(flow.exportMeetingNote).toHaveBeenLastCalledWith('note-1', 'share', { thoughts: true });
    await click('Full archive', 5);
    expect(flow.exportMeetingNote).toHaveBeenLastCalledWith('note-1', 'archive', {});
  });

  it('says that nothing was sent when no meeting holds an answer', async () => {
    const { flow } = meetingFlow([continued()]);
    flow.askAllMeetings.mockResolvedValue({ text: '', noEvidence: true, missing: ['pricing'] });
    await render(flow, { providerId: 'p', providerName: 'Claude' });
    await click('Ask'); await click('What did we decide about pricing?');
    await act(async () => { Array.from(container.querySelectorAll('.meeting-question-actions button')).at(-1)!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await new Promise(resolve => setTimeout(resolve, 5)); });
    expect(container.textContent).toContain('None of your meetings mention “pricing”. Nothing was sent to the AI.');
  });

  it('offers an interrupted recording for recovery, saving elsewhere or discarding', async () => {
    const { flow } = meetingFlow([emptyNote()]);
    flow.pendingMeetings.mockResolvedValue([{ id: 'rec-9', noteId: 'note-1', title: 'Project sync', createdAt: '2026-12-01T10:00:00.000Z', seconds: 754, damaged: false, missingSeconds: 0 }]);
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    await render(flow);
    expect(flow.pendingMeetings).toHaveBeenCalledWith(true);
    expect(container.textContent).toContain('12:34 is safe');
    await click('Discard', 5);
    expect(flow.discardPendingMeeting).not.toHaveBeenCalled();
    await click('Recover', 10);
    expect(flow.recoverMeeting).toHaveBeenCalledWith('rec-9');
    expect(flow.processMeeting).toHaveBeenCalledWith(expect.objectContaining({ id: 'note-1' }));
    expect(container.querySelector('.meeting-recovery')).toBeNull();
  });
});
