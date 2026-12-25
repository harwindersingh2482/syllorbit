// Opens every main screen of the real app with made-up data, takes pictures at
// the scales and widths people use, and looks for layout and accessibility
// problems. Needs `npm run build` first.
//   SYLLORBIT_SHOTS  folder for the pictures (required)
//   AXE_PATH         optional path to axe.min.js for the accessibility scan
const { chromium } = require('playwright-core');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createMeetingNotesStore } = require('../electron/meeting-notes-store.cjs');
const { createHistoryStore } = require('../electron/history-store.cjs');

const root = path.resolve(__dirname, '..');
const port = Number(process.env.PORT || 9361);
const shots = process.env.SYLLORBIT_SHOTS;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function seed(profile) {
  fs.mkdirSync(path.join(profile, 'recordings'), { recursive: true });
  const store = createMeetingNotesStore(path.join(profile, 'meeting-notes.json'), fs.promises);
  const lines = [[2, 'Thanks everyone. Let us settle the launch plan today.', 'Microphone'], [9, 'The brochure is not approved yet, so we should not print it.', 'Computer'], [21, 'Agreed. We launch on Friday the eighth.', 'Microphone'], [34, 'Priya will send the final price list, ₹1,500 not ₹15,000.', 'Computer'], [48, 'Who is booking the hall?', 'Microphone']];
  const note = await store.create('Launch planning');
  const file = path.join(profile, 'recordings', 'meeting-sample.webm'); fs.writeFileSync(file, 'x');
  const added = await store.addPart(note.id, { source: 'capture', path: file, start: 0, end: 62, status: 'ready' });
  const part = added.parts[0];
  let ready = await store.setPartTranscript(note.id, part.id, { language: 'en', model: 'base', segments: lines.map(([start, text]) => ({ start, end: start + 6, text })) });
  ready = await store.editTranscript(note.id, { type: 'rename', from: 'Microphone', to: 'Asha' }).catch(() => ready);
  const at = index => ({ segmentIds: [ready.segments[index].id], at: ready.segments[index].start });
  await store.setClaims(note.id, { revision: ready.revision, claims: [{ id: 'c1', kind: 'decision', text: 'Launch on Friday the eighth', status: 'confirmed', ...at(2) }, { id: 'c2', kind: 'question', text: 'Who books the hall?', status: 'open', ...at(4) }, { id: 'c3', kind: 'dependency', text: 'Printing waits for the brochure to be approved', status: 'open', ...at(1) }], actions: [{ id: 'a1', text: 'Send the final price list', owner: 'Priya', due: '', done: false, ...at(3) }] });
  await store.setSummary(note.id, 'The team agreed to launch on **Friday the eighth**. The brochure still needs approval.', 'concise', { revision: ready.revision });
  await store.update(note.id, { thoughts: 'Ask about parking for the event.' });
  for (const stage of ['transcript', 'recap', 'tasks']) await store.setStage(note.id, stage, 'ready');
  await store.create('Weekly sync');
  const history = createHistoryStore(path.join(profile, 'history.json'), fs.promises);
  for (const text of ['Do not send ₹15,000. Make that ₹1,500.', 'कल सुबह दस बजे मिलते हैं।', 'کل صبح دس بجے ملتے ہیں۔', 'Open src/ui/App.tsx and rename the n8n workflow.']) await history.append({ text, model: 'base', language: 'en', recordingName: '', durationSeconds: 6, appName: 'Notepad', purpose: 'dictation' });
  fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ theme: 'dark', shortcut: 'Control+Alt+Shift+F11', shortcutMode: 'toggle', dictationShortcutKey: 'Control+Alt+Shift+F11', pasteLastShortcutEnabled: false, transformShortcutEnabled: false, undoAIShortcutEnabled: false, scratchpadShortcutEnabled: false, doubleTapHandsFree: false, escToCancel: false, meetingDetection: false, muteSystemAudioWhileRecording: false, contextAwareness: false, checkForUpdates: false, localModel: 'base', meetingComputerSound: 'off' }));
  // An unfinished setup, so that the wizard opens while the harmless shortcut above stays in use.
  const done = !process.env.SETUP;
  fs.writeFileSync(path.join(profile, 'onboarding.json'), JSON.stringify({ version: 1, status: done ? 'complete' : 'in-progress', step: done ? 'done' : 'welcome', answers: {}, existingUser: false, announcementSeen: true, rerun: false, skipped: done, completedAt: null }));
}

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'syllorbit-screens-'));
  await seed(profile);
  const child = spawn(path.join(root, 'node_modules/electron/dist/electron.exe'), [`--remote-debugging-port=${port}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', root], { cwd: root, stdio: 'ignore', env: { ...process.env, HARVIONYX_TEST_USER_DATA: profile } });
  const exited = new Promise(resolve => child.once('exit', resolve));
  const problems = [];
  try {
    for (let i = 0; i < 80; i++) { try { await fetch(`http://127.0.0.1:${port}/json/version`); break; } catch { await wait(250); } }
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    let page; for (let i = 0; i < 80 && !page; i++) { page = browser.contexts()[0].pages().find(item => item.url().endsWith('index.html')); if (!page) await wait(250); }
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => problems.push(`script error: ${error}`));
    await page.locator('#root main').first().waitFor();
    const cdp = await page.context().newCDPSession(page);
    const size = async (width, height, scale = 1) => { await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false }); await wait(150); };
    const theme = async value => {
      if (process.env.SETUP) return;
      await page.locator('nav button[aria-label="Settings"]').click();
      const query = page.getByLabel('Search settings'); if (await query.inputValue()) await query.fill('');
      await page.getByRole('tab', { name: 'General' }).click();
      await page.getByRole('tabpanel').getByLabel('Appearance', { exact: true }).selectOption(value); await wait(200);
    };
    const nav = name => page.locator(`nav button[aria-label="${name}"]`).click();
    const screens = process.env.SETUP ? { setup: async () => undefined, 'setup-microphone': async () => { await page.getByRole('button', { name: 'Get started' }).click(); await wait(500); }, 'setup-model': async () => { await page.getByRole('button', { name: 'Continue' }).click(); await page.getByRole('radiogroup', { name: 'Speech model' }).locator('button').first().waitFor(); }, 'setup-try': async () => page.getByRole('button', { name: 'Continue' }).click() } : {
      home: () => nav('Home'), library: () => nav('Library'), tools: () => nav('Tools'), settings: () => nav('Settings'),
      'settings-search': async () => { await nav('Settings'); await page.getByLabel('Search settings').fill('mic'); },
      'settings-gpu': async () => { await nav('Settings'); await page.getByLabel('Search settings').fill(''); await page.getByRole('tab', { name: 'Advanced' }).click(); await page.getByRole('button', { name: /GPU pack/ }).scrollIntoViewIfNeeded(); },
      overview: async () => { await nav('Meetings'); await page.locator('.meeting-note-item', { hasText: 'Launch planning' }).click(); await page.getByRole('tab', { name: 'Overview' }).click(); },
      moment: async () => { await page.locator('.moment-link').first().click(); },
      transcript: async () => { await page.getByRole('tab', { name: 'Transcript' }).click(); },
      share: async () => { await page.getByRole('button', { name: 'Share', exact: true }).click(); await wait(200); },
    };
    const inspect = async name => {
      const wide = await page.evaluate(() => { const width = document.documentElement.clientWidth; const out = [...document.querySelectorAll('.app-content *, .setup-wizard *')].filter(node => { const box = node.getBoundingClientRect(); if (!box.width || !box.height || box.right <= width + 1) return false; for (let up = node.parentElement; up; up = up.parentElement) if (['auto', 'scroll', 'hidden', 'clip'].includes(getComputedStyle(up).overflowX) && up.getBoundingClientRect().right <= width + 1) return false; return true; }); return out.slice(0, 3).map(node => `${node.tagName.toLowerCase()}.${String(node.className).slice(0, 50)}`); });
      if (wide.length) problems.push(`${name}: runs off the right edge: ${wide.join(', ')}`);
      // A button or field that still has the browser's own look lost its style.
      const plain = await page.evaluate(() => { const look = {}; for (const tag of ['button', 'input', 'select', 'textarea']) { const probe = document.createElement(tag); probe.style.cssText = 'all: revert'; document.body.append(probe); look[tag] = getComputedStyle(probe).backgroundColor; probe.remove(); }
        return [...document.querySelectorAll('button, input:not([type="checkbox"], [type="radio"], [type="range"], [type="color"], [type="file"]), select, textarea')].filter(node => node.getBoundingClientRect().width > 4 && getComputedStyle(node).backgroundColor === look[node.localName] && getComputedStyle(node).backgroundImage === 'none').map(node => `${node.localName} "${node.getAttribute('aria-label') || node.textContent.trim().slice(0, 30)}"`); });
      if (plain.length) problems.push(`${name}: no styling: ${[...new Set(plain)].join(', ')}`);
      if (!process.env.AXE_PATH) return;
      await page.evaluate(fs.readFileSync(process.env.AXE_PATH, 'utf8'));
      const found = await page.evaluate(() => window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'], resultTypes: ['violations'] }).then(result => result.violations.map(item => `${item.id} (${item.impact}) x${item.nodes.length}: ${item.nodes.slice(0, 2).map(node => `${node.target.join(' ')} ${(node.any[0]?.message || node.failureSummary || '').slice(0, 130)}`).join(' | ')}`)));
      for (const item of found) problems.push(`${name}: ${item}`);
    };
    const views = [['dark', 1366, 820, 1, true], ['light', 1366, 820, 1, true], ['light-125', 1093, 656, 1.25], ['dark-150', 911, 547, 1.5], ['light-200', 683, 410, 2], ['dark-narrow', 420, 760, 1]].filter(view => !process.env.VIEWS || process.env.VIEWS.split(',').includes(view[0]));
    for (const [view, width, height, scale, scan] of views) {
      await size(width, height, scale); await theme(view.split('-')[0]);
      for (const [name, open] of Object.entries(screens)) {
        try { await open(); } catch (error) { problems.push(`${view} ${name}: could not be opened: ${String(error.message).split('\n')[0]}`); continue; }
        await wait(150); await page.screenshot({ path: path.join(shots, `${name}-${view}.png`) });
        if (scan) await inspect(`${view} ${name}`); else { const axe = process.env.AXE_PATH; delete process.env.AXE_PATH; await inspect(`${view} ${name}`); if (axe) process.env.AXE_PATH = axe; }
      }
      if (process.env.SETUP) break;
    }
    if (!process.env.SETUP && (!process.env.VIEWS || process.env.VIEWS.split(',').includes('extras'))) {
      const overlay = browser.contexts()[0].pages().find(item => item.url().endsWith('overlay.html'));
      if (!overlay) problems.push('the floating bar was not found');
      else {
        const bar = await overlay.context().newCDPSession(overlay);
        // The page keeps its drawing function to itself, so a second copy is loaded for the pictures.
        await bar.send('Runtime.evaluate', { expression: `(() => { ${fs.readFileSync(path.join(root, 'electron/recording-indicator-renderer.js'), 'utf8')}\n; window.drawBar = render; })()` });
        for (const [name, width, payload] of [['listening', 184, { mode: 'recording', level: 0 }], ['finishing', 108, { mode: 'processing' }], ['pasted', 230, { mode: 'processing', say: 'Paste requested in Notepad' }], ['draft', 340, { mode: 'resting', prompt: { title: 'Field changed. Your draft is safe.', body: 'It is kept until you close it.', accept: 'Copy', other: 'Choose target', side: 'above' } }]]) {
          await bar.send('Emulation.setDeviceMetricsOverride', { width, height: name === 'draft' ? 116 : 36, deviceScaleFactor: 2, mobile: false });
          await overlay.evaluate(value => { window.drawBar({ prompt: null, ...value }); document.body.style.background = '#667'; }, payload); await wait(120);
          await overlay.screenshot({ path: path.join(shots, `bar-${name}.png`) });
        }
      }
      await size(1366, 820); await page.emulateMedia({ forcedColors: 'active' });
      await screens.home(); await wait(200); await page.screenshot({ path: path.join(shots, 'home-high-contrast.png') });
      await screens.overview(); await wait(200); await page.screenshot({ path: path.join(shots, 'overview-high-contrast.png') });
      await page.emulateMedia({ forcedColors: null });
      // Every stop of the Tab key must be visible and show where it is.
      await screens.home(); await page.evaluate(() => { document.activeElement?.blur?.(); });
      const stops = [];
      for (let i = 0; i < 24; i++) { await page.keyboard.press('Tab'); stops.push(await page.evaluate(() => { const node = document.activeElement; const style = getComputedStyle(node); const box = node.getBoundingClientRect(); return { name: node.getAttribute('aria-label') || node.textContent.trim().slice(0, 30) || node.tagName, visible: box.width > 0 && box.height > 0, ring: style.outlineStyle !== 'none' || style.boxShadow !== 'none' }; })); }
      for (const stop of stops) if (!stop.visible || !stop.ring) problems.push(`keyboard: "${stop.name}" ${stop.visible ? 'has no focus mark' : 'is focused while invisible'}`);
      console.log('Tab order on Home:', [...new Set(stops.map(stop => stop.name))].join(' > '));
    }
  } catch (error) { problems.push(String(error.stack || error).slice(0, 900)); }
  finally { child.kill(); await exited; }
  const unique = [...new Set(problems)];
  console.log(unique.length ? unique.join('\n') : 'No problems found.');
  process.exitCode = unique.length ? 1 : 0;
})();
