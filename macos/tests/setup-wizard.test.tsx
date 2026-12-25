// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { correctedWord, SetupWizard } from '../src/ui/onboarding/SetupWizard';
import { FakeRecorder, installAudio } from './support/meeting-flow';

let root: Root, container: HTMLDivElement, audio: ReturnType<typeof installAudio>;
const applySettings = vi.fn(async () => true), onState = vi.fn();
const button = (label: string) => Array.from(container.querySelectorAll('button')).find(item => item.textContent === label || item.getAttribute('aria-label') === label)!;
const click = (label: string, ms = 5) => act(async () => { expect(button(label), label).toBeDefined(); button(label).click(); await new Promise(resolve => setTimeout(resolve, ms)); });
const state = { status: 'in-progress' as const, step: 'welcome' as const, answers: {}, required: true, showAnnouncement: false, existingUser: false, rerun: false, skipped: false };
const flow = {
  updateOnboarding: vi.fn(async () => state), completeOnboarding: vi.fn(async () => ({ ...state, status: 'complete' as const, required: false })), getImportSources: vi.fn(async () => ({ sources: [], legacyFolderFound: false })), canUndoImport: vi.fn(async () => false),
  listModels: vi.fn(async () => ({ models: [{ id: 'base', approximateGb: 0.15, downloaded: true }] })),
  getSystemProfile: vi.fn(async () => ({ recommended: 'base', reason: '', memoryGb: 16, cpuCount: 8, cpuName: '', gpuReady: false, gpuPackInstalled: false, freeDiskGb: 100, models: [{ id: 'base', name: 'Base', sizeGb: 0.15, speed: 'Fast', accuracy: 'Basic', languages: 'Many', needs: '', recommended: true, downloaded: true, fitsMemory: true, fitsDisk: true }] })),
  onTranscriptionProgress: vi.fn(() => () => undefined), saveRecording: vi.fn(async () => ({ saved: true, path: 'C:/rec/a.webm', bytes: 5 })), transcribe: vi.fn(async () => ({ text: 'Hello Prya, please bring 15 copies on Monday.' })), listProviders: vi.fn(async () => []),
};
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  audio = installAudio(); vi.clearAllMocks(); Object.assign(window, { flow });
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  await act(async () => { root.render(<SetupWizard state={state} theme="light" settings={{ shortcut: 'CapsLock', shortcutMode: 'hold', language: 'auto', theme: 'light', saveRecordings: false, launchAtLogin: false, showFloatingBarAtRest: false, formatting: 'clean', vocabulary: [], replacements: [] }} devices={[{ deviceId: 'm', label: 'Desk mic' }]} microphoneId="m" onMicrophone={vi.fn()} refreshDevices={vi.fn()} applySettings={applySettings} onModel={vi.fn()} refreshModels={vi.fn()} refreshProviders={vi.fn()} shortcutProbe={{ current: null }} onState={onState}/>); });
});
afterEach(async () => { await act(async () => { root.unmount(); }); container.remove(); audio.restore(); });

describe('first-time setup', () => {
  it('takes five steps, with microphone and shortcut together, and learns a corrected name', async () => {
    await click('Get started');
    expect(container.textContent).toContain('Step 2 of 5');
    expect(container.querySelector('[aria-label="Microphone level"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Dictation shortcut"]')).not.toBeNull();
    await click('Continue');
    expect(container.textContent).toContain('Base is installed and ready');
    expect(container.textContent).not.toContain('API key');
    await click('Continue');
    expect(container.textContent).toContain('Hello Priya, please bring 15 copies on Monday.');
    await click('Start dictating');
    const now = Date.now(); vi.spyOn(Date, 'now').mockReturnValue(now + 2000);
    await act(async () => { FakeRecorder.latest!.send(); }); await click('Stop', 20); vi.restoreAllMocks();
    const box = container.querySelector('[aria-label="Transcription"]') as HTMLTextAreaElement;
    expect(box.value).toContain('Prya');
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, box.value.replace('Prya', 'Priya')); box.dispatchEvent(new Event('input', { bubbles: true })); });
    await click('Learn it');
    expect(applySettings).toHaveBeenCalledWith({ replacements: [{ from: 'Prya', to: 'Priya' }], vocabulary: ['Priya'] });
    await click('Continue'); await click('Open Syllorbit');
    // An AI service added later does not start receiving dictations by itself.
    expect(applySettings).toHaveBeenLastCalledWith({ formatting: 'raw' });
    expect(onState).toHaveBeenCalledWith(expect.objectContaining({ status: 'complete' }));
  });

  it('only offers to learn when a single word was changed', () => {
    expect(correctedWord('call Prya now', 'call Priya now')).toEqual({ from: 'Prya', to: 'Priya' });
    expect(correctedWord('call Prya now', 'please call Priya')).toBeNull();
    expect(correctedWord('call Priya now', 'call Priya now')).toBeNull();
    expect(correctedWord('call Priya now', 'call Priya, now')).toBeNull();
  });
});
