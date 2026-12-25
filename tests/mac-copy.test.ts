import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// The Mac app has its own copy of the shared code. A fix made in one place and
// forgotten in the other would only show up on somebody's Mac, so this test
// names the few files that may differ and requires all others to be the same.
const root = path.resolve(__dirname, '..');
const MAY_DIFFER = new Set([
  'electron/correction-learning.cjs', 'electron/flow-features.cjs', 'electron/main.cjs', 'electron/meeting-detect.cjs', 'electron/pc-actions.cjs', 'electron/quick-menu.cjs', 'electron/recording-indicator.cjs', 'electron/shortcut-controller.cjs', 'electron/transcription-runtime.cjs', 'electron/windows-startup.cjs',
  'src/shortcuts/shortcut-capture.ts', 'src/ui/App.tsx', 'src/ui/ReadAloudPanel.tsx', 'src/ui/SettingsPanels.tsx', 'src/ui/onboarding/SetupWizard.tsx', 'src/ui/syllorbit-api.ts', 'src/ui/settings-search.ts',
]);
const read = (file: string) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
function files(dir: string): string[] {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? files(`${dir}/${entry.name}`) : /\.(cjs|js|ts|tsx|css)$/.test(entry.name) ? [`${dir}/${entry.name}`] : []);
}

describe.skipIf(!fs.existsSync(path.join(root, 'macos/electron')))('the Mac copy of the shared code', () => {
  it('has every shared file, unchanged unless it is known to be different', () => {
    const wrong = [...files('electron'), ...files('src'), 'overlay.html'].flatMap(file => {
      const copy = path.join(root, 'macos', file);
      if (!fs.existsSync(copy)) return [`${file} is missing`];
      return MAY_DIFFER.has(file) || read(path.join(root, file)) === read(copy) ? [] : [`${file} differs`];
    });
    expect(wrong).toEqual([]);
  });

  it('protects data and privacy in the same way in the files that differ', () => {
    const main = read(path.join(root, 'electron/main.cjs')), mac = read(path.join(root, 'macos/electron/main.cjs'));
    const channels = (text: string) => [...text.matchAll(/ipcMain\.handle\('([^']+)'/g)].map(match => match[1]).sort();
    expect(channels(mac)).toEqual(channels(main));
    for (const part of ['createLocalGuard', 'createWritingTarget', 'createMeetingService', 'createPassageIndex', 'meetingService.suspend()', 'meetingNotesStore.settled()', 'fetchText:url=>localGuard.']) {
      expect(main, `Windows: ${part}`).toContain(part);
      expect(mac, `Mac: ${part}`).toContain(part);
    }
  });
});
