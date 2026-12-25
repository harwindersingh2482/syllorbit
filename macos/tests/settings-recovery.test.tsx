// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { SettingsRecoveryNotice } from '../src/ui/SettingsRecoveryNotice';

const require = createRequire(import.meta.url);
const { createSettingsStore } = require('../electron/settings-store.cjs');

describe('starting with a damaged settings file', () => {
  let root: Root;
  let container: HTMLDivElement;
  const updateSettings = vi.fn(async () => ({}));
  const show = async (settingsProblem: unknown) => {
    Object.assign(window, { flow: { getAppInfo: async () => ({ settingsProblem }), updateSettings } });
    await act(async () => { root.render(<SettingsRecoveryNotice />); await Promise.resolve(); });
  };
  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    updateSettings.mockClear();
    container = document.createElement('div');
    root = createRoot(container);
  });
  afterEach(async () => { await act(async () => { root.unmount(); }); });

  it('says nothing after a normal start', async () => {
    await show(null);
    expect(container.innerHTML).toBe('');
  });

  it('says what happened and where the old file is, and saves only when accepted', async () => {
    await show({ kind: 'damaged', copy: 'C:\\profile\\settings.json.recovery-1.json' });
    expect(container.querySelector('[role="alert"]')!.textContent).toMatch(/settings file is damaged.*Online services.*stay off.*notes, history and recordings were not touched.*settings\.json\.recovery-1\.json/);
    expect(updateSettings).not.toHaveBeenCalled();
    await act(async () => { container.querySelector('button')!.click(); });
    expect(updateSettings).toHaveBeenCalledWith({});
    expect(container.innerHTML).toBe('');
  });

  it('leaves a file that could not be opened alone', async () => {
    await show({ kind: 'unreadable', copy: '' });
    await act(async () => { container.querySelector('button')!.click(); });
    expect(updateSettings).not.toHaveBeenCalled();
  });

  it('keeps the exact bytes and every other file of a profile on a real disk', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'syllorbit-recovery-'));
    try {
      const damaged = Buffer.from([0x7b, 0x22, 0xff, 0x00, 0x0d, 0x0a]);
      const others = { 'history.json': '[{"id":"1"}]', 'meeting-notes.json': '{"version":2}', 'recordings/one.webm': 'sound' };
      await fs.mkdir(path.join(dir, 'recordings'));
      for (const [name, value] of Object.entries(others)) await fs.writeFile(path.join(dir, name), value);
      const file = path.join(dir, 'settings.json');
      await fs.writeFile(file, damaged);
      const store = createSettingsStore(file, fs);
      const { copy } = await store.problem();
      expect((await fs.readFile(file)).equals(damaged)).toBe(true);
      await store.update({ theme: 'light' });
      expect((await fs.readFile(copy)).equals(damaged)).toBe(true);
      expect(JSON.parse(await fs.readFile(file, 'utf8'))).toMatchObject({ theme: 'light', keepEverythingLocal: true });
      for (const [name, value] of Object.entries(others)) expect(await fs.readFile(path.join(dir, name), 'utf8')).toBe(value);
      expect((await fs.readdir(dir)).sort()).toEqual(['history.json', 'meeting-notes.json', 'recordings', 'settings.json', path.basename(copy)].sort());
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  });

  it('protects the start in the Windows and the Mac app', async () => {
    for (const file of ['../electron/main.cjs', '../macos/electron/main.cjs']) {
      const main = await fs.readFile(path.resolve(__dirname, file), 'utf8').catch(() => '');
      if (!main) continue; // the Mac folder on its own
      const start = main.slice(main.indexOf('settingsProblem=await settingsStore.problem()'), main.indexOf('app.startup-failed'));
      expect(start.length).toBeGreaterThan(1000);
      expect(start).toContain("settingsProblem?.kind!=='unreadable')configureWindowsLogin");
      expect(start).not.toMatch(/await settingsStore\.update\(/);
    }
  });
});
