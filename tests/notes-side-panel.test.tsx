// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/ui/App';
import { meetingFlow } from './support/meeting-flow';

describe('notes side panel layout', () => {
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
      setWindowLayout: vi.fn(async (mode: string) => ({ mode })),
    } });
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { addEventListener: vi.fn(), removeEventListener: vi.fn(), enumerateDevices: vi.fn(async () => []), getUserMedia: vi.fn(async () => { throw new Error('no microphone in test'); }), getDisplayMedia: vi.fn(async () => { throw new Error('no display in test'); }) } });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root.render(<App />); await Promise.resolve(); });
  });

  afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
  });

  it('tells the main process it is ready for a quick note', () => {
    expect(document.documentElement.dataset.quickNoteReady).toBe('true');
  });

  it('opens Meeting notes in the compact side layout and starts a note', async () => {
    await act(async () => { window.dispatchEvent(new CustomEvent('harvionyx:quick-note', { detail: { layout: 'side' } })); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(container.querySelector('main')?.classList.contains('layout-side')).toBe(true);
    expect(container.querySelector('[aria-label="Meeting notes"]')?.hasAttribute('hidden')).toBe(false);
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalled();
  });

  it('returns to the full window from the side panel', async () => {
    await act(async () => { window.dispatchEvent(new CustomEvent('harvionyx:quick-note', { detail: { layout: 'side' } })); await new Promise(resolve => setTimeout(resolve, 0)); });
    const full = Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'Open full window');
    expect(full).toBeDefined();
    await act(async () => { full!.click(); await Promise.resolve(); });
    expect(container.querySelector('main')?.classList.contains('layout-side')).toBe(false);
    expect((window as unknown as { flow: Record<string, ReturnType<typeof vi.fn>> }).flow.setWindowLayout).toHaveBeenCalledWith('normal');
  });
});
