// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/ui/App';
import { SETTINGS_INDEX, searchSettings } from '../src/ui/settings-search';
import { meetingFlow } from './support/meeting-flow';

describe('separate application pages', () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(async () => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Object.assign(window, { flow: {
      transcriptionStatus: vi.fn(async () => ({ available: true, version: 'test' })),
      listModels: vi.fn(async () => ({ models: [] })),
      getDiagnostics: vi.fn(async () => ({ electronVersion: 'test', platform: 'win32', architecture: 'x64', electronSandbox: true, helper: { available: true, running: true }, shortcut: { shortcut: 'CapsLock', mode: 'hold', helperRunning: true, registered: true, held: false }, microphone: { permission: 'denied' } })),
      getSettings: vi.fn(async () => ({ shortcut: 'CapsLock', shortcutMode: 'hold', language: 'auto', formatting: 'raw', theme: 'light', vocabulary: [], personalInstructions: '', saveRecordings: true, aiCommandShortcutEnabled: false, aiCommandSilenceSeconds: 3, spokenEmojisEnabled: true, launchAtLogin: false, closeToTray: true, showFloatingBarAtRest: false, muteSystemAudioWhileRecording: true })),
      updateSettings: vi.fn(async (patch: Record<string, unknown>) => ({ shortcut: 'CapsLock', shortcutMode: 'hold', language: 'auto', formatting: 'raw', theme: 'light', vocabulary: [], personalInstructions: '', saveRecordings: true, aiCommandShortcutEnabled: false, aiCommandSilenceSeconds: 3, spokenEmojisEnabled: true, launchAtLogin: false, closeToTray: true, showFloatingBarAtRest: false, muteSystemAudioWhileRecording: true, ...patch })),
      listRecordings: vi.fn(async () => []), listHistory: vi.fn(async () => []), clearHistory: vi.fn(async () => ({ cleared: true, count: 2 })), clearRecordings: vi.fn(async () => ({ cleared: true, count: 1 })), importAudio: vi.fn(async () => ({ saved: true, name: 'sample.wav', path: 'sample.wav', bytes: 100 })), listProviders: vi.fn(async () => []),
      ...meetingFlow().flow,
      onTranscriptionProgress: vi.fn(() => () => undefined), onShortcutEvent: vi.fn(() => () => undefined), onRecordingCommand: vi.fn(() => () => undefined),
      onAppNavigate: vi.fn(() => () => undefined),
      setRecordingElapsed: vi.fn(async () => ({ seconds: 0 })), setRecordingLevel: vi.fn(async () => ({ level: 0 })), setIndicatorState: vi.fn(async (state: string) => ({ state })),
      microphonePermission: vi.fn(async () => ({ status: 'denied' })),
    } });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root.render(<App />); await Promise.resolve(); });
  });

  const press = (selector: string) => act(async () => { (container.querySelector(selector) as HTMLButtonElement).click(); await Promise.resolve(); });
  // History and recordings are filters of the Library; other pages open from Tools.
  const openPage = async (label: string) => {
    const filter = ({ History: 'Dictations', Recordings: 'Audio' } as Record<string, string>)[label];
    if (filter) { await press('nav button[aria-label="Library"]'); const choice = Array.from(container.querySelectorAll('.library-filters button')).find(item => item.textContent === filter) as HTMLButtonElement; await act(async () => { choice.click(); }); return; }
    if (container.querySelector(`nav button[aria-label="${label}"]`)) { await press(`nav button[aria-label="${label}"]`); return; }
    await press('nav button[aria-label="Tools"]');
    const tool = Array.from(container.querySelectorAll('.tool-open')).find(item => item.querySelector('strong')?.textContent === label) as HTMLButtonElement;
    await act(async () => { tool.click(); });
  };
  const openSettings = async (tab: string) => {
    await openPage('Settings');
    await act(async () => { (container.querySelector(`.settings-tabs button[aria-label="${tab}"]`) as HTMLButtonElement).click(); });
  };

  afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
  });

  it('shows only the selected page content and marks the active navigation tab', async () => {
    expect(container.textContent).toContain('Dictate anywhere');
    // The shortcut is said once, in the sentence that explains it.
    expect(container.querySelector('.app-content')!.textContent!.match(/Right Option/g)).toHaveLength(1);
    expect(container.querySelector('.stats-strip')).toBeNull();
    expect(Array.from(container.querySelectorAll('nav button')).map(item => item.textContent)).toEqual(['Home', 'Meetings', 'Library', 'Tools', 'Settings']);
    expect(container.textContent).not.toContain('Transcription history');
    await openPage('Recordings');
    expect(container.textContent).toContain('Your recordings');
    expect(container.textContent).not.toContain('Dictate anywhere');
    expect(container.querySelector('[aria-current="page"]')?.textContent).toContain('Library');
  });

  it('adds a separate Meeting notes page without moving settings into another page', async () => {
    await openPage('Meetings');
    expect(container.querySelector('[aria-label="Meeting notes"]')?.hasAttribute('hidden')).toBe(false);
    expect(container.textContent).toContain('Record it once. Find it again.');
    expect(container.querySelector('[aria-current="page"]')?.textContent).toContain('Meetings');
    expect(container.querySelector('[aria-label="AI providers"]')).toBeNull();
  });

  it('lets the speaker choose bullet points and adjust the pause threshold', async () => {
    await openSettings('Dictation');
    const select = (prefix:string) => Array.from(container.querySelectorAll('label'))
      .find(label=>label.textContent?.startsWith(prefix))!.querySelector('select')!;
    expect(select('When I pause').value).toBe('natural');
    expect(select('Pause length').value).toBe('1.1');
    const update = vi.fn(async (patch:object)=>({pauseLayout:'bullets', pauseSeconds:1.1,...patch}));
    Object.assign(window.flow,{updateSettings:update});
    for (const [label,value] of [['When I pause','bullets'],['Pause length','1.5']]) {
      await act(async()=>{const control=select(label);control.value=value;control.dispatchEvent(new Event('change',{bubbles:true}));});
    }
    expect(update).toHaveBeenCalledWith({pauseLayout:'bullets',pauseMode:'strict'});
    await act(async()=>{const control=select('When I pause');control.value='numbered';control.dispatchEvent(new Event('change',{bubbles:true}));});
    expect(update).toHaveBeenCalledWith({pauseLayout:'numbered',pauseMode:'strict'});
    expect(update).toHaveBeenCalledWith({pauseSeconds:1.5});
  });

  it('keeps provider, appearance and dictation controls in their Settings categories', async () => {
    await openSettings('AI Providers');
    expect(container.textContent).toContain('AI providers');
    await openSettings('General');
    expect(container.querySelector('[aria-label="Appearance"]')).not.toBeNull();
    expect(container.textContent).not.toContain('Your recordings');
    await openSettings('Dictation');
    expect(container.querySelector('[aria-label="AI command auto-stop silence"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Convert spoken emoji phrases"]')).not.toBeNull();
  });

  it('keeps microphone, shortcut capture and background startup controls in Settings', async () => {
    await openSettings('Audio');
    expect(container.querySelector('[aria-label="Microphone"]')).not.toBeNull();
    await openSettings('Shortcuts');
    expect(container.querySelector('[aria-label="Recording mode"]')).not.toBeNull();
    await openSettings('General');
    expect(container.querySelector('[aria-label="Start Syllorbit when I sign in"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Close to menu bar"]')).not.toBeNull();
    expect(container.textContent).toContain('stays compact and expands while your pointer is over it');
  });

  it('exposes the reversible system playback mute preference in Settings', async () => {
    await openSettings('Audio');
    const control = container.querySelector('[aria-label="Mute other audio while recording"]') as HTMLInputElement;
    expect(control).not.toBeNull();
    expect(control.checked).toBe(true);
    await act(async () => { control.click(); await Promise.resolve(); });
    expect((window as typeof window & { flow: { updateSettings: ReturnType<typeof vi.fn> } }).flow.updateSettings).toHaveBeenCalledWith({ muteSystemAudioWhileRecording: false });
    expect(container.textContent).toContain('Music continues playing silently');
  });

  it('switches from Caps Lock hold to a registered default toggle shortcut', async () => {
    await openSettings('Shortcuts');
    const mode = container.querySelector('[aria-label="Recording mode"]') as HTMLSelectElement;
    await act(async () => { mode.value = 'toggle'; mode.dispatchEvent(new Event('change', { bubbles: true })); await Promise.resolve(); });
    expect((window as typeof window & { flow: { updateSettings: ReturnType<typeof vi.fn> } }).flow.updateSettings).toHaveBeenCalledWith({ shortcutMode: 'toggle', shortcut: 'Control+Shift+Space' });
  });

  it('pauses Home motion when hidden and resumes when visible', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get');
    try {
      for (const state of ['hidden', 'visible'] as const) {
        visibility.mockReturnValue(state);
        await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
        expect(container.querySelector('.dictate-card')?.getAttribute('data-motion')).toBe(state === 'visible' ? 'running' : 'paused');
      }
      await act(async () => { (container.querySelector('button[aria-label="Library"]') as HTMLButtonElement).click(); });
      expect(container.querySelector('.dictate-card')).toBeNull();
    } finally { visibility.mockRestore(); }
  });

  it('uses the centered Syllorbit symbol in the Dictate control', async () => {
    const mark = container.querySelector('.recording-symbol img') as HTMLImageElement | null;
    expect(mark).not.toBeNull();
    expect(mark?.getAttribute('src')).toContain('syllorbit-symbol-');
  });

  it('asks before clearing transcript history only and explains what stays', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    await act(async () => { (container.querySelector('button[aria-label="Library"]') as HTMLButtonElement).click(); });
    await openPage('History');
    const clearButton = Array.from(container.querySelectorAll('button')).find(button => button.textContent?.includes('Clear history'));
    expect(clearButton).toBeDefined();
    await act(async () => { clearButton?.click(); await Promise.resolve(); });
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Clear transcript history only'));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Audio recordings, downloaded models'));
    expect((window as typeof window & { flow: { clearHistory: ReturnType<typeof vi.fn> } }).flow.clearHistory).toHaveBeenCalledOnce();
    expect((window as typeof window & { flow: { clearRecordings: ReturnType<typeof vi.fn> } }).flow.clearRecordings).not.toHaveBeenCalled();
  });

  it('leaves transcript history untouched when clear is cancelled', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    await act(async () => { (container.querySelector('button[aria-label="Library"]') as HTMLButtonElement).click(); });
    await openPage('History');
    const clearButton = Array.from(container.querySelectorAll('button')).find(button => button.textContent?.includes('Clear history'));
    await act(async () => { clearButton?.click(); await Promise.resolve(); });
    expect((window as typeof window & { flow: { clearHistory: ReturnType<typeof vi.fn> } }).flow.clearHistory).not.toHaveBeenCalled();
  });

  it('clears only audio from Recordings after confirmation', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    await openPage('Recordings');
    const clearButton = Array.from(container.querySelectorAll('button')).find(button => button.textContent?.includes('Clear recordings'));
    expect(clearButton).toBeDefined();
    await act(async () => { clearButton?.click(); await Promise.resolve(); });
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('saved audio recordings only'));
    const flow = (window as typeof window & { flow: { clearRecordings: ReturnType<typeof vi.fn>; clearHistory: ReturnType<typeof vi.fn> } }).flow;
    expect(flow.clearRecordings).toHaveBeenCalledOnce();
    expect(flow.clearHistory).not.toHaveBeenCalled();
  });

  it('provides an in-app getting started guide', async () => {
    await openPage('Help');
    expect(container.textContent).toContain('Getting started');
    expect(container.textContent).toContain('Hold Right Option (⌥) while speaking');
    expect(container.textContent).toContain('optional AI writing');
    expect(container.textContent).toContain('Capture a meeting note.');
  });

  it('imports a selected external audio file through the preload API', async () => {
    await openPage('Recordings');
    const input = container.querySelector('input[aria-label="Import audio file"]') as HTMLInputElement;
    const file = { name: 'speech.wav', arrayBuffer: vi.fn(async () => new ArrayBuffer(16)) };
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); await Promise.resolve(); await Promise.resolve(); });
    const importAudio = (window as typeof window & { flow: { importAudio: ReturnType<typeof vi.fn> } }).flow.importAudio;
    expect(importAudio).toHaveBeenCalledOnce();
    expect(importAudio.mock.calls[0][1]).toBe('speech.wav');
  });

  it('finds settings by everyday words, and every result leads to a real control', async () => {
    expect(searchSettings('mic')[0]).toMatchObject({ name: 'Microphone', tab: 'audio' });
    expect(searchSettings('paste').map(item => item.name)).toContain('Paste last dictation shortcut');
    expect(searchSettings('offline').map(item => item.name)).toContain('Keep everything local');
    const missing: string[] = [];
    const tabs = { general: 'General', dictation: 'Dictation', audio: 'Audio', shortcuts: 'Shortcuts', providers: 'AI Providers', privacy: 'Privacy and Security', data: 'Data Management', advanced: 'Advanced', about: 'About' };
    for (const item of SETTINGS_INDEX) { await openSettings(tabs[item.tab]); if (item.control && !container.querySelector(`[role="tabpanel"] [aria-label="${item.control}"]`)) missing.push(item.name); }
    // The cloud and local choices each hide the other's controls.
    expect(missing).toEqual([]);
  });

  it('shows where speech, writing and storage happen, and can keep everything local', async () => {
    await openSettings('General');
    for (const text of ['Speech processing: this computer', 'Writing and notes AI: off', 'Storage: this computer']) expect(container.textContent).toContain(text);
    await press('[aria-label="Keep everything local"]');
    expect((window as unknown as { flow: { updateSettings: ReturnType<typeof vi.fn> } }).flow.updateSettings).toHaveBeenCalledWith({ keepEverythingLocal: true });
    expect(container.textContent).toContain('Everything stays on this computer');
  });

  it('pins a tool to the menu', async () => {
    await press('nav button[aria-label="Tools"]');
    await press('[aria-label="Pin Dictionary"]');
    expect(Array.from(container.querySelectorAll('nav button')).map(item => item.textContent)).toEqual(['Home', 'Meetings', 'Library', 'Tools', 'Dictionary', 'Settings']);
  });
});
