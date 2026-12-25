import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { WHISPER_LANGUAGES as UI_LANGUAGES } from '../src/ui/languages';

const require = createRequire(import.meta.url);
const { WHISPER_LANGUAGES, LANGUAGE_CODES } = require('../electron/languages.cjs') as { WHISPER_LANGUAGES: { code: string; name: string }[]; LANGUAGE_CODES: string[] };
const { createSettingsStore } = require('../electron/settings-store.cjs') as { createSettingsStore: (file: string, io: Record<string, unknown>) => { get: () => Promise<Record<string, unknown>>; update: (patch: Record<string, unknown>) => Promise<Record<string, unknown>> } };

function loadPreload() {
  const invoke = vi.fn(async () => ({}));
  let flow: Record<string, (...args: unknown[]) => unknown> = {};
  const ipcRenderer = new Proxy({ invoke }, { get: (target, key) => (target as Record<string | symbol, unknown>)[key] ?? vi.fn() });
  const electron = { contextBridge: { exposeInMainWorld: (name: string, api: typeof flow) => { if (name === 'flow') flow = api; } }, ipcRenderer, webUtils: { getPathForFile: vi.fn() } };
  vm.runInNewContext(readFileSync(resolve(__dirname, '../electron/preload.cjs'), 'utf8'), { require: (name: string) => (name === 'electron' ? electron : require(name)), process: { platform: 'win32', versions: process.versions, env: {} }, console });
  return { flow, invoke };
}

describe('language support', () => {
  it('offers every Whisper language, including Punjabi, with automatic detection', () => {
    expect(WHISPER_LANGUAGES).toHaveLength(100);
    expect(WHISPER_LANGUAGES).toContainEqual({ code: 'pa', name: 'Punjabi' });
    expect(LANGUAGE_CODES[0]).toBe('auto');
    expect(new Set(LANGUAGE_CODES).size).toBe(LANGUAGE_CODES.length);
  });

  it('keeps the settings dropdown list identical to the main-process list', () => {
    expect(UI_LANGUAGES.map(item => item.code).sort()).toEqual(WHISPER_LANGUAGES.map(item => item.code).sort());
    expect(UI_LANGUAGES.find(item => item.code === 'pa')?.name).toBe('Punjabi');
  });

  it('matches the languages the installed faster-whisper recognises', () => {
    const output = execFileSync('python', ['-c', 'import json; from faster_whisper.tokenizer import _LANGUAGE_CODES as L; print(json.dumps(list(L)))'], { encoding: 'utf8' });
    expect(WHISPER_LANGUAGES.map(item => item.code).sort()).toEqual((JSON.parse(output) as string[]).sort());
  }, 30000); // starting Python and importing faster-whisper can take several seconds

  it('lets the preload send any supported language and rejects unknown ones', () => {
    const { flow, invoke } = loadPreload();
    flow.transcribe('id-1', 'C:\\rec\\a.webm', 'small', 'pa', [], { purpose: 'meeting' });
    expect(invoke).toHaveBeenCalledWith('transcription:run', expect.objectContaining({ language: 'pa' }));
    for (const code of LANGUAGE_CODES) expect(() => flow.transcribe('id-2', 'C:\\rec\\a.webm', 'small', code, [], {})).not.toThrow();
    expect(() => flow.transcribe('id-3', 'C:\\rec\\a.webm', 'small', 'xx', [], {})).toThrow();
  });

  it('saves Punjabi as the dictation language', async () => {
    let stored = '';
    const store = createSettingsStore('settings.json', { readFile: async () => { if (!stored) throw Object.assign(new Error('missing'), { code: 'ENOENT' }); return stored; }, writeFile: async (_file: string, text: string) => { stored = text; }, rename: async () => undefined, mkdir: async () => undefined });
    expect((await store.update({ language: 'pa' })).language).toBe('pa');
    await expect(store.update({ language: 'klingon' })).rejects.toThrow(/language/i);
  });

  it('allows the podcast recap summary style through the preload', () => {
    const { flow, invoke } = loadPreload();
    flow.processMeeting({ id: 'note-1', providerId: 'p1', summaryType: 'podcast', steps: ['recap'] });
    expect(invoke).toHaveBeenCalledWith('meeting:process', { id: 'note-1', providerId: 'p1', summaryType: 'podcast', steps: ['recap'] });
  });
});
