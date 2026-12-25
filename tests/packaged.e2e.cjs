// Starts the packaged app (release/win-unpacked) on a copy of a 1.3.0 profile
// with the browser part and the speech worker cut off from the network, and
// checks that the upgrade keeps everything, that speech works with only what is
// inside the package, and that no process of the app has a connection open to
// another computer.
//   HARVIONYX_MODEL_DIR  a folder that holds the "base" speech model
//   APP_EXE              another Syllorbit.exe to test
//   TRIALS               warm dictations to time (default 30)
const { chromium } = require('playwright-core');
const { spawn, execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const exe = process.env.APP_EXE || path.join(root, 'release/win-unpacked/Syllorbit.exe');
const port = Number(process.env.PORT || 9381);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'syllorbit-packaged-'));
fs.cpSync(path.join(root, 'tests/fixtures/profile-1.3.0'), profile, { recursive: true });
const settingsFile = path.join(profile, 'settings.json');
// Keys and detection that could disturb the person at this computer are off.
fs.writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(settingsFile, 'utf8')), shortcut: 'Control+Alt+Shift+F11', shortcutMode: 'toggle', dictationShortcutKey: 'Control+Alt+Shift+F11', pasteLastShortcutEnabled: false, transformShortcutEnabled: false, undoAIShortcutEnabled: false, scratchpadShortcutEnabled: false, doubleTapHandsFree: false, escToCancel: false, meetingDetection: false, muteSystemAudioWhileRecording: false, contextAwareness: false, checkForUpdates: false }));
const old = JSON.parse(fs.readFileSync(path.join(profile, 'meeting-notes.json'), 'utf8'));
// The package must work without a Python on this computer and without a network.
const env = { ...process.env, HARVIONYX_TEST_USER_DATA: profile, HTTP_PROXY: 'http://127.0.0.1:9', HTTPS_PROXY: 'http://127.0.0.1:9', HF_HUB_OFFLINE: '1' };
delete env.HARVIONYX_PYTHON;

// Connections from this copy of the app to anything but this computer.
function outsideConnections() {
  const script = `$ids=@(Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith('${path.dirname(exe).replace(/'/g, "''")}') } | Select-Object -ExpandProperty Id); 'processes='+$ids.Count; Get-NetTCPConnection -ErrorAction SilentlyContinue | Where-Object { $ids -contains $_.OwningProcess -and $_.RemoteAddress -notin '127.0.0.1','::1','0.0.0.0','::' } | ForEach-Object { $_.RemoteAddress+':'+$_.RemotePort }`;
  const lines = execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean);
  assert.ok(Number(lines[0].split('=')[1]) > 0, 'the app was not found among the running programs');
  return lines.slice(1);
}

async function launch() {
  const child = spawn(exe, [`--remote-debugging-port=${port}`, '--proxy-server=127.0.0.1:9', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'], { stdio: 'ignore', env });
  const exited = new Promise(resolve => child.once('exit', resolve));
  for (let i = 0; i < 120; i += 1) { try { await fetch(`http://127.0.0.1:${port}/json/version`); break; } catch { await wait(250); } }
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  let page; for (let i = 0; i < 120 && !page; i += 1) { page = browser.contexts()[0].pages().find(item => item.url().endsWith('index.html')); if (!page) await wait(250); }
  await page.locator('#root main').first().waitFor();
  return { page, stop: async () => { child.kill(); await exited; } };
}

(async () => {
  const report = { profile };
  let app = await launch();
  try {
    report.version = (await app.page.evaluate(() => window.flow.getAppInfo())).version;
    assert.equal(report.version, require('../package.json').version);
    const notes = await app.page.evaluate(ids => Promise.all(ids.map(id => window.flow.getMeetingNote(id))), old.map(note => note.id));
    notes.forEach((note, index) => { assert.equal(note.title, old[index].title); assert.equal(note.transcript, old[index].transcript); assert.equal(note.thoughts, old[index].thoughts); });
    report.notesKept = `${notes.length} of ${old.length}`;
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(profile, 'meeting-notes.before-1.4.json'), 'utf8')), old);
    report.originalKept = true;
    report.speech = await app.page.evaluate(() => window.flow.transcriptionStatus());
    assert.equal(report.speech.available, true);
    const audio = path.join(profile, 'recordings', 'known-speech.wav'); fs.mkdirSync(path.dirname(audio), { recursive: true }); fs.copyFileSync(path.join(root, 'tests/fixtures/known-speech.wav'), audio);
    const dictate = count => app.page.evaluate(async ({ audio, count }) => {
      const times = [], texts = []; let text = '';
      for (let i = 0; i < count; i += 1) {
        const start = performance.now();
        text = (await window.flow.transcribe(crypto.randomUUID(), audio, 'base', 'en', [], { purpose: 'dictation', durationSeconds: 7 })).text; times.push(performance.now() - start); texts.push(text);
      }
      return { text, times, texts };
    }, { audio, count });
    report.outside = outsideConnections();
    const cold = await dictate(1); assert.match(cold.text, /quick brown fox/i);
    report.text = cold.text; report.coldMs = Math.round(cold.times[0]);
    const trials = await dictate(Number(process.env.TRIALS || 30)), warm = trials.times.sort((a, b) => a - b);
    report.differentTexts = [...new Set([cold.text, ...trials.texts])];
    report.warm = { trials: warm.length, medianMs: Math.round(warm[warm.length >> 1]), p95Ms: Math.round(warm[Math.min(warm.length - 1, Math.floor(warm.length * 0.95))]) };
    report.outside.push(...outsideConnections()); assert.deepEqual(report.outside, []);
    await app.stop(); app = await launch();
    report.afterRestart = (await app.page.evaluate(() => window.flow.listMeetings({}))).total;
    assert.equal(report.afterRestart, old.length);
    report.passed = true;
  } catch (error) { report.error = String(error.stack || error).slice(0, 900); process.exitCode = 1; }
  finally { await app.stop(); }
  console.log(JSON.stringify(report, null, 1));
})();
