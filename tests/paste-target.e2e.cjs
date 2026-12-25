// Dictates into another program with the real app, the real shortcut and the
// real paste, using a synthetic voice in place of the microphone. The other
// program is a small test editor, so nothing of the person's own is touched.
// It takes the keyboard focus for about 45 seconds. Windows only. Needs:
//   HARVIONYX_MODEL_DIR   a folder that holds the "base" speech model
//   APP_EXE               the packaged app (default release/win-unpacked)
const { chromium } = require('playwright-core');
const { spawn, execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const root = path.resolve(__dirname, '..');
const exe = process.env.APP_EXE || path.join(root, 'release/win-unpacked/Syllorbit.exe');
const port = 9383;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'syllorbit-paste-'));
fs.cpSync(path.join(root, 'tests/fixtures/profile-1.3.0'), profile, { recursive: true });
const settingsFile = path.join(profile, 'settings.json');
fs.writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(settingsFile, 'utf8')), shortcut: 'Control+Alt+Shift+F11', shortcutMode: 'toggle', localModel: 'base', language: 'en', formatting: 'raw', pasteLastShortcutEnabled: false, transformShortcutEnabled: false, undoAIShortcutEnabled: false, scratchpadShortcutEnabled: false, doubleTapHandsFree: false, meetingDetection: false, muteSystemAudioWhileRecording: false, checkForUpdates: false }));
const env = { ...process.env, HARVIONYX_TEST_USER_DATA: profile, HF_HUB_OFFLINE: '1' };
delete env.HARVIONYX_PYTHON;

const editorExe = path.join(profile, 'TestEditor.exe');
execFileSync(path.join(process.env.WINDIR || 'C:/Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'), ['-nologo', '-target:exe', `-out:${editorExe}`, '-r:System.Windows.Forms.dll', '-r:System.Drawing.dll', path.join(__dirname, 'helpers', 'TestEditor.cs')]);

(async () => {
  const report = {};
  const app = spawn(exe, [`--remote-debugging-port=${port}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${path.join(__dirname, 'fixtures', 'known-speech.wav')}`], { stdio: 'ignore', env });
  const appGone = new Promise(resolve => app.once('exit', resolve));
  let editor = null;
  try {
    for (let i = 0; i < 120; i += 1) { try { await fetch(`http://127.0.0.1:${port}/json/version`); break; } catch { await wait(250); } }
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    let page; for (let i = 0; i < 120 && !page; i += 1) { page = browser.contexts()[0].pages().find(item => item.url().endsWith('index.html')); if (!page) await wait(250); }
    await page.locator('#root main').first().waitFor();
    await wait(4000);

    // The editor takes the front from Syllorbit's own window, the way launchers do.
    // Electron may then still call its own window focused, which once let a paste through.
    await page.bringToFront(); await wait(300);
    editor = spawn(editorExe, [], { stdio: ['pipe', 'pipe', 'inherit'] });
    const answers = readline.createInterface({ input: editor.stdout })[Symbol.asyncIterator]();
    const ask = async command => { editor.stdin.write(`${command}\n`); return (await answers.next()).value; };
    const fields = async () => Buffer.from(await ask('read'), 'base64').toString('utf8').split('\u0001');
    const press = async () => { if (await ask('press') !== 'yes') throw new Error('The test editor lost the focus, so the test stopped'); };
    const draft = () => page.evaluate(() => window.flow.dictationDraft('get'));
    const count = text => (text.match(/quick brown fox/gi) || []).length;
    // One dictation: starts in `from`, ends in `to`.
    const dictate = async (from, to) => {
      await ask('clear'); assert.equal(await ask('front'), 'yes', 'the test editor could not come to the front');
      await ask(from); await wait(900); await press(); await wait(8200);
      if (to !== from) { await ask(to); await wait(400); }
      await press(); const start = performance.now();
      for (let i = 0; i < 300; i += 1) { const all = await fields(); if (all.some(Boolean) || await draft()) break; await wait(50); }
      const ms = Math.round(performance.now() - start); await wait(1500);
      if (await page.evaluate(() => document.hasFocus())) report.appStillCalledItselfFocused = (report.appStillCalledItselfFocused || 0) + 1;
      return { ms, fields: await fields(), draft: await draft() };
    };

    const clipboard = await ask('clipboard');
    report.dictations = [];
    for (let i = 0; i < 3; i += 1) {
      const result = await dictate('first', 'first');
      assert.equal(count(result.fields[0]), 1, `expected the sentence once: ${JSON.stringify(result)}`);
      assert.deepEqual(result.fields.slice(1), ['', '']); assert.equal(result.draft, null);
      report.dictations.push({ stopToTextMs: result.ms, text: result.fields[0] });
    }
    assert.equal(await ask('clipboard'), clipboard, 'the clipboard was not put back'); report.clipboardPutBack = true;

    for (const [name, from, to] of [['focusMovedToAnotherField', 'first', 'second'], ['passwordField', 'secret', 'secret']]) {
      const result = await dictate(from, to);
      assert.deepEqual(result.fields, ['', '', ''], name); assert.ok(result.draft && count(result.draft.text) === 1, `${name}: ${JSON.stringify(result)}`);
      report[name] = `nothing typed, kept as a draft: ${result.draft.title}`;
      await page.evaluate(() => window.flow.dictationDraft('discard'));
    }
    assert.equal(await ask('clipboard'), clipboard); report.passed = true;
  } catch (error) { report.error = String(error.stack || error).slice(0, 900); process.exitCode = 1; }
  finally { editor?.stdin.end(); app.kill(); await appGone; }
  console.log(JSON.stringify(report, null, 1));
})();
