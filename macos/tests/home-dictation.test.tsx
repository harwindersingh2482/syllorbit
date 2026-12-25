// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/ui/App';
import { emptyNote, FakeRecorder, installAudio, meetingFlow } from './support/meeting-flow';

type Mock = ReturnType<typeof vi.fn>;
let root: Root, container: HTMLDivElement, audio: ReturnType<typeof installAudio>, flow: Record<string, Mock>;
let shortcut: (event: { type: string }) => void, draftChanged: (waiting: boolean) => void;
const settle = (ms = 0) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
const button = (label: string) => Array.from(container.querySelectorAll('button')).find(item => item.textContent === label || item.getAttribute('aria-label') === label)!;
const click = (label: string, ms = 5) => act(async () => { expect(button(label), label).toBeDefined(); button(label).click(); await new Promise(resolve => setTimeout(resolve, ms)); });
const status = () => container.querySelector('.status-line')!.textContent;

async function open(patch: Record<string, unknown> = {}, levels?: { mic: number; pc: number }) {
  audio = installAudio(levels);
  const settings = { shortcut: 'Control+Shift+Space', shortcutMode: 'toggle', language: 'en', formatting: 'raw', theme: 'light', vocabulary: [], saveRecordings: false, pauseLayout: 'off', localModel: 'base' };
  flow = { ...meetingFlow([emptyNote({ title: 'Launch review' })]).flow,
    transcriptionStatus: vi.fn(async () => ({ available: true, version: 'test' })), listModels: vi.fn(async () => ({ models: [{ id: 'base', approximateGb: 0.1, downloaded: true }] })), getDiagnostics: vi.fn(async () => null),
    getSettings: vi.fn(async () => settings), updateSettings: vi.fn(async (value: object) => ({ ...settings, ...value })), listRecordings: vi.fn(async () => [{ name: 'old.webm', path: 'C:/rec/old.webm', savedAt: '2026-12-01T09:00:00.000Z' }]),
    listHistory: vi.fn(async () => [{ id: 'h1', createdAt: '2026-12-02T10:00:00.000Z', text: 'Earlier words', recordingName: '', model: 'base', language: 'en' }]), listProviders: vi.fn(async () => []), reportDiagnostic: vi.fn(async () => ({})),
    onShortcutEvent: vi.fn((callback: typeof shortcut) => { shortcut = callback; return () => undefined; }), onRecordingCommand: vi.fn(() => () => undefined), onAppNavigate: vi.fn(() => () => undefined), setRecordingElapsed: vi.fn(async () => ({})), microphonePermission: vi.fn(async () => ({ status: 'granted' })),
    transcribe: vi.fn(async () => ({ text: 'Send the brief on Friday.', language: 'en', languageProbability: 1 })), insertText: vi.fn(async () => ({ inserted: true, app: 'Notepad' })),
    dictationDraft: vi.fn(async () => null), onDictationDraft: vi.fn((callback: typeof draftChanged) => { draftChanged = callback; return () => undefined; }), scratchpadList: vi.fn(async () => [{ id: 's1', title: '', text: 'A loose thought', createdAt: '', updatedAt: '2026-12-03T10:00:00.000Z' }]), ...patch } as unknown as typeof flow;
  Object.assign(window, { flow });
  await act(async () => { root.render(<App/>); await new Promise(resolve => setTimeout(resolve, 5)); });
}
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(async () => { await act(async () => { root.unmount(); }); container.remove(); audio.restore(); vi.restoreAllMocks(); });

describe('dictating from Home', () => {
  it('writes a practice dictation into its own field and never into another app', async () => {
    await open();
    await click('Try dictation here');
    expect(container.textContent).toContain('Nothing is typed into other apps');
    // Finishing with the shortcut must not turn practice into a paste.
    await act(async () => { FakeRecorder.latest!.send(); shortcut({ type: 'toggle' }); await new Promise(resolve => setTimeout(resolve, 400)); });
    expect((container.querySelector('#practice-field') as HTMLTextAreaElement).value).toBe('Send the brief on Friday.');
    expect(flow.insertText).not.toHaveBeenCalled();
  });

  it('says a paste was requested, never that the text arrived', async () => {
    await open();
    await act(async () => { shortcut({ type: 'toggle' }); await new Promise(resolve => setTimeout(resolve, 5)); });
    await act(async () => { FakeRecorder.latest!.send(); shortcut({ type: 'toggle' }); await new Promise(resolve => setTimeout(resolve, 400)); });
    expect(flow.insertText).toHaveBeenCalledWith('Send the brief on Friday.');
    expect(status()).toContain('Paste requested in Notepad');
  });

  it('keeps the words as a draft on Home when the field changed', async () => {
    await open({ insertText: vi.fn(async () => ({ inserted: false, draft: true, message: 'Field changed. Your draft is safe.' })) });
    flow.dictationDraft.mockResolvedValue({ text: 'Send the brief on Friday.', title: 'Field changed. Your draft is safe.' });
    await act(async () => { shortcut({ type: 'toggle' }); await new Promise(resolve => setTimeout(resolve, 5)); });
    await act(async () => { shortcut({ type: 'toggle' }); await new Promise(resolve => setTimeout(resolve, 400)); draftChanged(true); });
    await settle(5);
    expect(status()).toContain('Field changed. Your draft is safe. It is waiting on Home.');
    const card = container.querySelector('[aria-label="Draft waiting"]')!;
    expect(card.textContent).toContain('Send the brief on Friday.');
    await click('Copy'); expect(flow.dictationDraft).toHaveBeenLastCalledWith('copy');
    await click('Discard'); expect(flow.dictationDraft).toHaveBeenLastCalledWith('discard');
    expect(container.querySelector('[aria-label="Draft waiting"]')).toBeNull();
  });

  it('still writes down what was said before the microphone was unplugged', async () => {
    await open();
    await act(async () => { shortcut({ type: 'toggle' }); await new Promise(resolve => setTimeout(resolve, 5)); });
    await act(async () => { const recorder = FakeRecorder.latest!; recorder.send(); recorder.state = 'inactive'; audio.microphone.getAudioTracks()[0].onended!(new Event('ended')); await new Promise(resolve => setTimeout(resolve, 400)); });
    expect(flow.saveRecording).toHaveBeenCalledOnce();
    expect(flow.insertText).toHaveBeenCalledWith('Send the brief on Friday.');
    expect(status()).toContain('The microphone was disconnected, so this may be cut short.');
  });

  it('warns about a silent microphone while there is time to switch', async () => {
    await open({}, { mic: 0, pc: 0 });
    await click('Try dictation here');
    const now = Date.now(); vi.spyOn(Date, 'now').mockReturnValue(now + 3000);
    await settle(120);
    expect(container.querySelector('.home-warning')?.textContent).toContain('No sound from this microphone');
    expect(container.querySelector('.home-warning select')).not.toBeNull();
  });

  it('uses the language chosen for now without changing the saved one', async () => {
    await open();
    const select = container.querySelector('[aria-label="Language for now"]') as HTMLSelectElement;
    expect(Array.from(select.options).map(item => item.value)).toEqual(['', 'auto', 'en', 'hi', 'pa', 'ur']);
    await act(async () => { select.value = 'hi'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    await click('Try dictation here'); await click('Stop', 400);
    expect(flow.transcribe.mock.calls[0][3]).toBe('hi');
    expect(flow.updateSettings).not.toHaveBeenCalledWith(expect.objectContaining({ language: 'hi' }));
  });

  it('saves audio only from Tools, keeps the file and writes nothing down', async () => {
    await open();
    await click('Tools');
    await act(async () => { (Array.from(container.querySelectorAll('.tool-open')).find(item => item.textContent?.includes('Save audio only')) as HTMLButtonElement).click(); await new Promise(resolve => setTimeout(resolve, 5)); });
    await click('Stop and save', 400);
    expect(flow.saveRecording).toHaveBeenCalledWith(expect.anything(), expect.any(String), 'keep');
    expect(flow.transcribe).not.toHaveBeenCalled();
  });

  it('lists every kind of work in one timeline, unfinished recordings included', async () => {
    await open();
    flow.pendingMeetings.mockResolvedValue([{ id: 'rec-1', noteId: 'x', title: 'Cut off call', createdAt: '2026-12-04T10:00:00.000Z', seconds: 61, damaged: false, missingSeconds: 0 }]);
    await click('Library', 10);
    const rows = () => Array.from(container.querySelectorAll('.library-list li strong')).map(item => item.textContent);
    expect(rows()).toEqual(['Cut off call', 'A loose thought', 'Earlier words', 'Launch review', 'old.webm']);
    expect(container.querySelector('.library-list')!.textContent).toContain('01:01 is safe');
    await click('Drafts'); expect(rows()).toEqual(['A loose thought']);
  });
});
