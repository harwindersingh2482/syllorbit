// Starts the packaged app (release/win-unpacked) with settings files that made
// 1.3.0 stop before it showed a window: one unknown value, a file cut off in
// the middle, and a file another program holds open. Made-up profile only.
//   APP_EXE   another Syllorbit.exe to test
const { chromium } = require('playwright-core');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const exe = process.env.APP_EXE || path.join(root, 'release/win-unpacked/Syllorbit.exe');
let nextPort = Number(process.env.PORT || 9383);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Keys and detection that could disturb the person at this computer are off.
const quiet = { shortcut: 'Control+Alt+Shift+F11', shortcutMode: 'toggle', dictationShortcutKey: 'Control+Alt+Shift+F11', pasteLastShortcutEnabled: false, transformShortcutEnabled: false, undoAIShortcutEnabled: false, scratchpadShortcutEnabled: false, doubleTapHandsFree: false, escToCancel: false, meetingDetection: false, muteSystemAudioWhileRecording: false, contextAwareness: false, checkForUpdates: false };

function profileWith(change) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'syllorbit-damaged-'));
  fs.cpSync(path.join(root, 'tests/fixtures/profile-1.3.0'), profile, { recursive: true });
  const file = path.join(profile, 'settings.json');
  const settings = { ...JSON.parse(fs.readFileSync(file, 'utf8')), ...quiet };
  fs.writeFileSync(file, change(settings));
  return { profile, file, settings, before: fs.readFileSync(file), notes: JSON.parse(fs.readFileSync(path.join(profile, 'meeting-notes.json'), 'utf8')) };
}

async function launch(profile) {
  const began = Date.now(), port = nextPort++; // Windows may hold a port for a moment after a program ends
  const child = spawn(exe, [`--remote-debugging-port=${port}`, '--proxy-server=127.0.0.1:9'], { stdio: 'ignore', env: { ...process.env, HARVIONYX_TEST_USER_DATA: profile, HTTP_PROXY: 'http://127.0.0.1:9', HTTPS_PROXY: 'http://127.0.0.1:9', HF_HUB_OFFLINE: '1' } });
  let ended = false; const exited = new Promise(resolve => child.once('exit', () => { ended = true; resolve(); }));
  const stop = async () => { child.kill(); await exited; };
  try {
    for (let up = false; !up;) { assert.equal(ended, false, 'the app ended while starting'); assert.ok(Date.now() - began < 45000, 'the app did not answer'); try { up = (await fetch(`http://127.0.0.1:${port}/json/version`)).ok; } catch { await wait(250); } }
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    let page; for (let i = 0; i < 80 && !page; i += 1) { page = browser.contexts()[0].pages().find(item => item.url().endsWith('index.html')); if (!page) await wait(250); }
    assert.ok(page, 'no window appeared');
    await page.locator('#root main').first().waitFor({ timeout: 20000 });
    return { page, stop, seconds: ((Date.now() - began) / 1000).toFixed(1) };
  } catch (error) { await stop(); throw error; }
}
const notice = page => page.locator('.settings-recovery');
const copies = profile => fs.readdirSync(profile).filter(name => name.includes('recovery-'));

async function check(name, made, { title, copied, keeps, during }) {
  let app = await launch(made.profile);
  const result = { name, startSeconds: [app.seconds] };
  try {
    await notice(app.page).waitFor({ timeout: 10000 });
    result.notice = (await notice(app.page).locator('strong').innerText()).trim();
    assert.match(result.notice, title);
    const settings = await app.page.evaluate(() => window.flow.getSettings());
    for (const [key, value] of Object.entries(keeps(made.settings))) assert.deepEqual(settings[key], value, key);
    assert.equal((await app.page.evaluate(() => window.flow.listMeetings({}))).total, made.notes.length);
    result.meetings = made.notes.length;
    if (during) await during();
    if (copied) {
      await notice(app.page).getByRole('button').click();
      for (let i = 0; i < 40 && !copies(made.profile).length; i += 1) await wait(100);
      assert.equal(copies(made.profile).length, 1);
      assert.ok(fs.readFileSync(path.join(made.profile, copies(made.profile)[0])).equals(made.before), 'the copy is not exact');
      result.exactCopy = true;
      await wait(500);
    } else {
      assert.ok(fs.readFileSync(made.file).equals(made.before), 'the file was changed');
      result.fileLeftAlone = true;
    }
    await app.stop(); app = await launch(made.profile); result.startSeconds.push(app.seconds); await wait(1500);
    assert.equal(await notice(app.page).count(), 0, 'the message came back');
    const again = await app.page.evaluate(() => window.flow.getSettings());
    for (const [key, value] of Object.entries(keeps(made.settings))) if (copied) assert.deepEqual(again[key], value, key);
    if (!copied) assert.equal(again.dictationShortcutKey, made.settings.dictationShortcutKey);
    result.nextStart = 'no message';
    result.passed = true;
  } catch (error) { result.error = String(error.stack || error).slice(0, 700); process.exitCode = 1; }
  finally { await app.stop(); }
  console.log(JSON.stringify(result));
}

(async () => {
  await check('one unknown value', profileWith(s => JSON.stringify({ ...s, theme: 'not-a-theme', language: 42 })), { title: /Some settings/, copied: true, keeps: s => quiet });
  await check('cut off in the middle', profileWith(s => { const text = JSON.stringify(s); return text.slice(0, text.length >> 1); }), { title: /damaged/, copied: true, keeps: () => ({ meetingDetection: false, checkForUpdates: false, launchAtLogin: false, contextAwareness: false }) });
  const locked = profileWith(s => JSON.stringify(s));
  const holder = spawn('powershell.exe', ['-NoProfile', '-Command', `$f=[IO.File]::Open('${locked.file.replace(/'/g, "''")}','Open','Read','None'); [Console]::Out.WriteLine('held'); [void][Console]::In.ReadLine(); $f.Close()`], { stdio: ['pipe', 'pipe', 'ignore'] });
  await new Promise(resolve => holder.stdout.once('data', resolve));
  await check('held by another program', locked, { title: /could not be opened/, copied: false, keeps: () => ({ meetingDetection: false, checkForUpdates: false, launchAtLogin: false }), during: async () => { const closed = new Promise(resolve => holder.once('exit', resolve)); holder.stdin.end('\n'); await closed; } });
})();
