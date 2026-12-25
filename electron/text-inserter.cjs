function createTextInserter({ clipboard, sendPaste, sendCopy = null, keepClipboard = null, wait = ms => new Promise(resolve => setTimeout(resolve, ms)), restoreDelayMs = 500, copyTimeoutMs = 600, copyPollMs = 30 }) {
  let queue = Promise.resolve();

  // Remembers what is on the clipboard and returns the way to put it back.
  // On Windows a native helper holds every format: files, Excel cells, and the
  // mark with which password managers keep a password out of the clipboard
  // history. Electron can write only text, formatting and pictures, which is
  // what is used without the helper. `writeBuffer` is not an option: other
  // programs cannot read what it writes.
  async function holdClipboard() {
    if (keepClipboard) try { return await keepClipboard(); } catch { /* use the simpler way */ }
    const saved = { text: clipboard.readText() };
    if (clipboard.availableFormats().some(format => format !== 'text/plain')) {
      const html = clipboard.readHTML(), rtf = clipboard.readRTF(), image = clipboard.readImage();
      if (html) saved.html = html;
      if (rtf) saved.rtf = rtf;
      if (image && !image.isEmpty()) saved.image = image;
    }
    if (!saved.text) delete saved.text;
    return { restore: async () => { if (Object.keys(saved).length) clipboard.write(saved); else clipboard.clear(); }, release: () => {} };
  }

  async function perform(text, checkTarget) {
    if (typeof text !== 'string' || !text.trim() || text.length > 1000000) throw new Error('Invalid text for insertion');
    if(checkTarget)await checkTarget(performCapture);
    const held = await holdClipboard();
    let operationError;
    try {
      clipboard.writeText(text);
      await sendPaste();
      await wait(restoreDelayMs);
    } catch (error) {
      operationError = error;
    }
    let restoreError;
    try {
      // Something copied while the paste was settling is newer than what was
      // saved, so it stays.
      if (operationError || clipboard.readText() === text) await held.restore(); else held.release();
    } catch (error) {
      restoreError = error;
    }
    if (restoreError) throw new Error(`Text insertion finished but clipboard restoration failed: ${restoreError.message}`);
    if (operationError) throw operationError;
    return { inserted: true };
  }

  // Copies the current selection of the foreground application without
  // permanently changing the user's clipboard. Returns '' when nothing is
  // selected (the clipboard stays empty after Ctrl+C).
  async function performCapture({ lineCopyEditor = false } = {}) {
    if (typeof sendCopy !== 'function') return '';
    const held = await holdClipboard();
    let text = '';
    try {
      clipboard.clear();
      await sendCopy();
      for (let waited = 0; waited <= copyTimeoutMs; waited += copyPollMs) {
        const value = clipboard.readText();
        if (value) { text = value; break; }
        await wait(copyPollMs);
      }
    } catch {
      text = '';
    }
    try { await held.restore(); } catch { /* best effort; the selection text is still returned */ }
    // Editors such as VS Code copy the whole current line when nothing is
    // selected. There a lone line ending in a newline is treated as "no
    // selection" so the AI result is not pasted as a duplicate line. In other
    // apps the same shape is a real selection (a triple-clicked paragraph).
    if (lineCopyEditor && /^[^\n]*\r?\n$/.test(text)) return '';
    if (!text.trim() || text.length > 100000) return '';
    return text;
  }

  function enqueue(action) {
    const result = queue.then(action);
    queue = result.catch(() => undefined);
    return result;
  }

  return Object.freeze({
    insert: (text, checkTarget) => enqueue(() => perform(text, checkTarget)),
    captureSelection: options => enqueue(() => performCapture(options)),
  });
}

// Older Windows helpers return only the process and title.
function sameDestination(expected, current) {
  return Boolean(expected?.process && current && expected.process === current.process &&
    expected.title === current.title && (!expected.windowId || expected.windowId === current.windowId) &&
    (!expected.fieldId || expected.fieldId === current.fieldId));
}

// Talks to the helper that holds the clipboard (native/ClipboardKeeper.cs).
function createClipboardKeeper({ spawn, helperPath, timeoutMs = 2500 }) {
  return function keepClipboard() {
    return new Promise((resolve, reject) => {
      const child = spawn(helperPath, ['--keep-clipboard'], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
      let heard = '', waiting = null;
      const expect = (word, done, fail) => {
        const timer = setTimeout(() => { waiting = null; child.kill(); fail(new Error('The clipboard helper did not answer')); }, timeoutMs);
        waiting = { word, done: () => { clearTimeout(timer); waiting = null; done(); }, fail: error => { clearTimeout(timer); waiting = null; fail(error); } };
      };
      child.stdin.on('error', () => {});
      child.once('error', error => waiting?.fail(error));
      child.once('close', () => waiting?.fail(new Error('The clipboard could not be kept')));
      child.stdout.on('data', data => { heard += data; if (waiting && heard.includes(waiting.word)) { heard = ''; waiting.done(); } });
      expect('kept', () => resolve({
        restore: () => new Promise((done, fail) => { expect('restored', done, fail); child.stdin.end('restore\n'); }),
        release: () => child.stdin.end(),
      }), reject);
    });
  };
}

module.exports = { createClipboardKeeper, createTextInserter, sameDestination };
