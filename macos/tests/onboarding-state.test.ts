import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { createOnboardingState, ONBOARDING_VERSION, STEP_IDS } = require('../electron/onboarding-state.cjs');

let dir: string;
const file = () => path.join(dir, 'onboarding.json');
const make = (existingUser = false) => createOnboardingState({ filePath: file(), io: fs.promises, isExistingUser: async () => existingUser, now: () => new Date('2026-12-09T10:00:00Z') });

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'syllorbit-onboarding-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe('first-time setup state', () => {
  it('starts a fresh install at the first step with setup required', async () => {
    const state = await make().get();
    expect(state).toMatchObject({ version: ONBOARDING_VERSION, status: 'pending', step: STEP_IDS[0], existingUser: false, showAnnouncement: false, required: true });
  });

  it('does not force existing users through setup and shows the rename notice once', async () => {
    const store = make(true);
    expect(await store.get()).toMatchObject({ status: 'complete', existingUser: true, showAnnouncement: true, required: false });
    await store.dismissAnnouncement();
    expect(await store.get()).toMatchObject({ status: 'complete', showAnnouncement: false, required: false });
    expect(await make(true).get()).toMatchObject({ showAnnouncement: false });
  });

  it('saves progress so setup resumes at the same step after an unexpected close', async () => {
    const store = make();
    await store.update({ step: 'microphone', answers: { dataChoice: 'fresh' } });
    await store.update({ step: 'model', answers: { microphoneId: 'mic-1' } });
    const resumed = await make().get();
    expect(resumed).toMatchObject({ status: 'in-progress', step: 'model', required: true });
    expect(resumed.answers).toEqual({ dataChoice: 'fresh', microphoneId: 'mic-1' });
  });

  it('records completion and never asks again', async () => {
    const store = make();
    await store.update({ step: 'try' });
    const done = await store.complete();
    expect(done).toMatchObject({ status: 'complete', required: false, completedAt: '2026-12-09T10:00:00.000Z' });
    expect(await make().get()).toMatchObject({ status: 'complete', required: false });
  });

  it('lets a user skip setup, which also ends it', async () => {
    const store = make();
    expect(await store.complete({ skipped: true })).toMatchObject({ status: 'complete', skipped: true, required: false });
  });

  it('can be run again from Settings without losing the completed state if abandoned', async () => {
    const store = make(true);
    await store.dismissAnnouncement();
    const rerun = await store.restart();
    expect(rerun).toMatchObject({ status: 'in-progress', step: STEP_IDS[0], rerun: true, required: true });
    // Closing the app in the middle of a voluntary re-run must not trap the user in setup.
    expect(await make(true).get()).toMatchObject({ rerun: true, required: true });
    expect(await store.complete()).toMatchObject({ status: 'complete', rerun: false, required: false });
  });

  it('rejects unknown steps, unknown fields and oversized or secret-looking answers', async () => {
    const store = make();
    await expect(store.update({ step: 'nope' })).rejects.toThrow(/step/i);
    await expect(store.update({ status: 'complete' })).rejects.toThrow(/Unsupported/);
    await expect(store.update({ answers: { apiKey: 'sk-secret' } })).rejects.toThrow(/answer/i);
    await expect(store.update({ answers: { dataChoice: 'x'.repeat(500) } })).rejects.toThrow(/answer/i);
    expect(fs.existsSync(file()) ? fs.readFileSync(file(), 'utf8') : '').not.toContain('sk-secret');
  });

  it('recovers from a corrupt state file instead of looping or crashing', async () => {
    fs.writeFileSync(file(), '{not json');
    expect(await make().get()).toMatchObject({ status: 'pending', required: true });
    fs.writeFileSync(file(), '{not json');
    expect(await make(true).get()).toMatchObject({ status: 'complete', required: false });
  });

  it('restarts setup from the first step when a newer setup version changes the steps', async () => {
    fs.writeFileSync(file(), JSON.stringify({ version: 0, status: 'in-progress', step: 'something-old', answers: {} }));
    expect(await make().get()).toMatchObject({ status: 'in-progress', step: STEP_IDS[0] });
    fs.writeFileSync(file(), JSON.stringify({ version: 0, status: 'complete', step: 'something-old' }));
    expect(await make().get()).toMatchObject({ status: 'complete', required: false });
  });
});
