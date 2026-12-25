// Checks with the real Windows clipboard that a paste puts back what was there,
// readable by other programs. Run with Electron:
//   node_modules/electron/dist/electron.exe tests/clipboard.e2e.cjs
// Whatever is on the clipboard now is held first and put back at the end.
const { app, clipboard, nativeImage } = require('electron');
const { execFileSync, spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createClipboardKeeper, createTextInserter } = require('../electron/text-inserter.cjs');
const keepClipboard = createClipboardKeeper({ spawn, helperPath: path.join(__dirname, '../native/HarvionyxKeyboardHook.exe') });
const powershell = script => execFileSync('powershell.exe', ['-NoProfile', '-STA', '-Command', `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $c=[System.Windows.Forms.Clipboard]; ${script}`], { encoding: 'utf8' }).trim();
// What another program finds on the clipboard.
const look = () => powershell("$i=$c::GetImage(); 'text='+$c::GetText()+'|html='+$c::GetText('Html').Contains('<b>made-up</b>')+'|files='+(@($c::GetFileDropList()) -join ';')+'|image='+$(if($i){''+$i.Width+'x'+$i.Height})+'|private='+$c::ContainsData('ExcludeClipboardContentFromMonitorProcessing')");

app.whenReady().then(async () => {
  const lines = []; let code = 0;
  const own = await keepClipboard();
  try {
    const file = path.join(__dirname, 'fixtures', 'known-speech.wav').replace(/'/g, "''");
    const cases = {
      'plain text': () => clipboard.writeText('made-up text'),
      'formatted text': () => clipboard.write({ text: 'made-up', html: '<b>made-up</b>' }),
      'a picture': () => clipboard.writeImage(nativeImage.createFromBitmap(Buffer.alloc(12 * 8 * 4, 200), { width: 12, height: 8 })),
      'a copied file': () => powershell(`$l=New-Object System.Collections.Specialized.StringCollection; [void]$l.Add('${file}'); $c::SetFileDropList($l)`),
      'a password marked private': () => powershell("$d=New-Object System.Windows.Forms.DataObject; $d.SetText('made-up secret'); $d.SetData('ExcludeClipboardContentFromMonitorProcessing',(New-Object System.IO.MemoryStream(,[byte[]](0,0,0,0)))); $c::SetDataObject($d,$true)"),
    };
    for (const [name, put] of Object.entries(cases)) for (const [way, keep] of [['helper', keepClipboard], ['without helper', null]]) {
      if (!keep && /file|password/.test(name)) continue;
      put(); const before = look(); let pasted = '', at = 0;
      const start = performance.now();
      await createTextInserter({ clipboard, keepClipboard: keep, restoreDelayMs: 60, sendPaste: async () => { at = performance.now() - start; pasted = clipboard.readText(); } }).insert('dictated words');
      assert.equal(pasted, 'dictated words'); assert.equal(look(), before, name);
      lines.push(`PASS ${name} (${way}): put back; ready to paste after ${Math.round(at)} ms`);
    }
    clipboard.writeText('old');
    await createTextInserter({ clipboard, keepClipboard, restoreDelayMs: 60, sendPaste: async () => clipboard.writeText('copied meanwhile') }).insert('dictated words');
    assert.equal(clipboard.readText(), 'copied meanwhile'); lines.push('PASS something copied during the paste stays');
  } catch (error) { code = 1; lines.push(`FAIL ${String(error.stack || error).slice(0, 700)}`); }
  finally { await own.restore(); }
  console.log(lines.join('\n')); app.exit(code);
});
