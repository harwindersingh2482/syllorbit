// Drives the real app with a synthetic voice in place of the microphone:
// record, end the app abruptly, recover, continue, transcribe and play.
// Everything happens in a throwaway profile. Needs `npm run build` first and:
//   HARVIONYX_PYTHON      a Python with python/requirements.txt installed
//   HARVIONYX_MODEL_DIR   a folder that holds the "base" speech model
//   SYLLORBIT_SHOTS       optional folder for screenshots
const { chromium } = require('playwright-core');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const port = 9351;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function launch(profile) {
  const child = spawn(path.join(root, 'node_modules/electron/dist/electron.exe'), [
    `--remote-debugging-port=${port}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
    `--use-file-for-fake-audio-capture=${path.join(__dirname, 'fixtures', 'known-speech.wav')}`, root,
  ], { cwd: root, env: { ...process.env, HARVIONYX_TEST_USER_DATA: profile } });
  let log = '';
  child.stdout.on('data', data => { log += data; }); child.stderr.on('data', data => { log += data; });
  const exited = new Promise(resolve => child.once('exit', resolve));
  try {
    for (let i = 0; i < 80; i++) { try { await fetch(`http://127.0.0.1:${port}/json/version`); break; } catch { await wait(250); } }
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    let page;
    for (let i = 0; i < 80 && !page; i++) { page = browser.contexts()[0].pages().find(item => item.url().endsWith('index.html')); if (!page) await wait(250); }
    assert.ok(page, `No window. ${log.slice(-1500)}`);
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    await page.locator('#root main').waitFor({ timeout: 15000 });
    return { page, errors, exited, child, log: () => log, kill: async () => { child.kill(); await exited; await wait(400); } };
  } catch (error) { child.kill(); throw error; }
}

(async () => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'syllorbit-e2e-'));
  // Shortcuts and detection stay off so a copy already in use is not disturbed.
  await fs.writeFile(path.join(profile, 'settings.json'), JSON.stringify({ shortcut: 'Control+Alt+Shift+F11', shortcutMode: 'toggle', dictationShortcutKey: 'Control+Alt+Shift+F11', aiCommandShortcutEnabled: false, pasteLastShortcutEnabled: false, transformShortcutEnabled: false, undoAIShortcutEnabled: false, scratchpadShortcutEnabled: false, doubleTapHandsFree: false, escToCancel: false, meetingDetection: false, muteSystemAudioWhileRecording: false, contextAwareness: false, checkForUpdates: false, localModel: 'base', language: 'en', meetingLiveTranscript: false, gpuAcceleration: false }));
  await fs.writeFile(path.join(profile, 'onboarding.json'), JSON.stringify({ version: 1, status: 'complete', step: 'done', answers: {}, existingUser: false, announcementSeen: true, rerun: false, skipped: true, completedAt: null }));
  const shots = process.env.SYLLORBIT_SHOTS;
  const shoot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const result = { profile };
  let app;
  const button = name => app.page.getByRole('button', { name, exact: true });
  const saved = async () => { const text = await app.page.locator('.meeting-saved').innerText().catch(() => ''); const found = /(\d+):(\d+)/.exec(text); return found ? Number(found[1]) * 60 + Number(found[2]) : -1; };
  try {
    app = await launch(profile);
    await app.page.getByRole('button', { name: 'Meetings' }).first().click();
    await button('Record meeting').first().click();
    await app.page.getByText('Tell everyone that you are recording').waitFor();
    await wait(1500);
    result.preflightLevel = await app.page.locator('.meeting-preflight .meeting-level i').first().evaluate(bar => parseFloat(bar.style.width));
    assert.ok(result.preflightLevel > 0, 'the preflight meter must move');
    await shoot(app.page, 'meeting-preflight');
    await button('Start recording').click();
    await app.page.locator('#meeting-thoughts').fill('Typed during the call');
    for (let i = 0; i < 60 && await saved() < 10; i++) await wait(250);
    await shoot(app.page, 'meeting-recording');
    result.savedBeforeCrash = await saved();
    result.elapsedBeforeCrash = await app.page.locator('.meeting-capture-time').innerText();
    await app.kill();

    app = await launch(profile);
    await app.page.getByRole('button', { name: 'Meetings' }).first().click();
    const recovery = app.page.locator('.meeting-recovery');
    await recovery.waitFor({ timeout: 10000 });
    result.recovery = (await recovery.innerText()).replace(/\s+/g, ' ');
    await shoot(app.page, 'meeting-recovery');
    await button('Recover').click();
    await app.page.locator('.transcript-line').first().waitFor({ state: 'attached', timeout: 60000 }).catch(() => undefined);
    const note = async () => (await app.page.evaluate(async () => { const { notes } = await window.flow.listMeetings({}); return window.flow.getMeetingNote(notes[0].id); }));
    for (let i = 0; i < 240 && (await note()).stages.transcript?.state !== 'ready'; i++) await wait(250);
    let current = await note();
    assert.match(current.transcript, /quick brown fox/i);
    assert.equal(current.thoughts, 'Typed during the call');
    assert.equal(current.parts.length, 1);
    assert.ok(current.parts[0].end >= result.savedBeforeCrash, 'everything confirmed as saved must be recovered');

    await button('Record more').click();
    await button('Start recording').click();
    for (let i = 0; i < 60 && await saved() < current.durationSeconds + 8; i++) await wait(250);
    await button('Stop').click();
    for (let i = 0; i < 240; i++) { current = await note(); if (current.parts.length === 2 && current.segments.some(item => item.partId === current.parts[1].id) && current.stages.transcript?.state === 'ready') break; await wait(250); }
    result.parts = current.parts.map(item => [item.sequence, item.start, item.end, item.status]);
    result.segments = current.segments.map(item => [item.start, item.end, current.parts.findIndex(p => p.id === item.partId) + 1, item.text]);
    assert.equal(current.parts.length, 2);
    const second = current.segments.find(item => item.partId === current.parts[1].id);
    await app.page.getByRole('tab', { name: 'Transcript' }).click();
    await shoot(app.page, 'meeting-transcript');
    await app.page.locator('.transcript-stamp').nth(current.segments.indexOf(second)).click();
    const player = app.page.locator('audio.meeting-player');
    await player.waitFor();
    await wait(1200);
    result.player = await player.evaluate(audio => ({ time: audio.currentTime, duration: audio.duration, error: audio.error?.message || '' }));
    assert.equal(result.player.error, '');
    assert.ok(Math.abs(result.player.duration - (current.parts[1].end - current.parts[1].start)) < 0.6, `the player shows ${result.player.duration} seconds`);
    assert.ok(Math.abs(result.player.time - (second.start - current.parts[1].start) - 1) < 1.5, `playback began at ${result.player.time}`);
    // The recovered file must also play from its middle, not only from the start.
    await app.page.locator('.meeting-parts li').first().getByRole('button', { name: 'Play recording 1' }).click();
    await wait(900);
    await player.evaluate(audio => { audio.currentTime = 8; });
    await wait(900);
    result.recoveredPlayer = await player.evaluate(audio => ({ time: audio.currentTime, duration: audio.duration }));
    assert.ok(result.recoveredPlayer.time > 8.3 && result.recoveredPlayer.duration > 9.5);
    await app.page.getByRole('tab', { name: 'Overview' }).click();
    await shoot(app.page, 'meeting-overview');
    result.files = current.parts.map(item => item.path);
    assert.deepEqual(app.errors, []);
    result.passed = true;
  } catch (error) {
    result.error = String(error.stack || error);
    if (app) { await shoot(app.page, 'failure').catch(() => undefined); result.body = (await app.page.locator('body').innerText().catch(() => '')).slice(0, 1500); result.pageErrors = app.errors; }
    process.exitCode = 1;
  } finally { if (app) await app.kill(); console.log(JSON.stringify(result, null, 1)); }
})();
