const MODES = new Set(['hidden', 'resting', 'recording', 'processing']);

// A card shown on the bar itself: a detected meeting, or a short message.
const PROMPT_WIDTH = 360;
const PROMPT_EXTRA = 76;
const BAR_HEIGHT = 36;

function createRecordingIndicator({ BrowserWindow, screen, filePath, preloadPath, onAction = () => {}, setIntervalFn = setInterval, clearIntervalFn = clearInterval, setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout, hoverPollMs = 33, settings = null, isQuitting = () => false }) {
  let indicator = null;
  let mode = 'hidden';
  let hovered = false;
  let aiCommandEnabled = false;
  let language = '';
  let pointerInteractive = false;
  let hoverTimer = null;
  let elapsed = 0;
  let level = 0;
  let theme = 'dark';
  let variant = 'dictation';
  let customPosition = null; // Set when user drags the bar to a custom position
  let prompt = null; // The card on screen: { title, body, accept, onAccept, onDismiss, side, timer, restore }
  let pending = null; // A card waiting for a recording to finish
  // A card that must stay until it is answered (a ringing alarm). Another card
  // may cover it for a moment; it comes back when that one goes.
  let stuck = null;
  let restHiddenUntil = 0; // The bar stays away at rest until this time
  let restTimer = null;
  let wantsRest = false; // The app last asked for the resting bar
  let closing = false; // True only while the app itself closes the bar
  let said = null; // A short result on the bar: { text, timer, next }

  // Load saved position asynchronously at startup
  if (settings) {
    settings.get().then(prefs => {
      if (prefs && prefs.floatingBarPosition && Number.isFinite(prefs.floatingBarPosition.x) && Number.isFinite(prefs.floatingBarPosition.y)) {
        customPosition = prefs.floatingBarPosition;
      }
    }).catch(() => {});
  }

  function payload() { return { mode, elapsed, level, theme: 'dark', hovered, aiCommandEnabled, language, prompt: promptView(), ...(said ? { say: said.text } : {}) }; }
  function promptView() { return prompt ? { title: prompt.title, body: prompt.body, accept: prompt.accept, ...(prompt.other ? { other: prompt.other } : {}), side: prompt.side } : null; }
  function sendUpdate() {
    if (indicator && !indicator.isDestroyed()) indicator.webContents?.send('recording:indicator-update', payload());
  }
  // The dictation/AI-command look travels on its own channel so the update
  // payload stays stable for existing consumers.
  function sendVariant() {
    if (indicator && !indicator.isDestroyed()) indicator.webContents?.send('recording:indicator-variant', { variant });
  }

  // Keeps the bar on the monitor the user is working on: when the pointer is
  // on another display, re-centre the bar at the bottom of that display.
  function followCursorDisplay() {
    // If user has set a custom position, don't auto-reposition to cursor display
    if (customPosition !== null) return false;
    if (!indicator || indicator.isDestroyed() || typeof screen.getDisplayNearestPoint !== 'function' || typeof screen.getCursorScreenPoint !== 'function') return false;
    let point;
    try { point = screen.getCursorScreenPoint(); } catch { return false; }
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
    const target = screen.getDisplayNearestPoint(point);
    const bounds = indicator.getBounds();
    const current = screen.getDisplayMatching ? screen.getDisplayMatching(bounds) : null;
    if (!target || !target.workArea || (current && current.id !== undefined && current.id === target.id)) return false;
    const area = target.workArea;
    indicator.setBounds({ x: area.x + Math.floor((area.width - bounds.width) / 2), y: area.y + area.height - 52, width: bounds.width, height: bounds.height });
    return true;
  }

  // A saved position can end up under the taskbar or off the screen (a
  // different monitor, scale or taskbar size since it was saved). Pull the
  // bar back inside the usable area so it can always be seen.
  function fitInsideWorkArea(bounds) {
    let display = null;
    try { display = screen.getDisplayMatching ? screen.getDisplayMatching(bounds) : screen.getPrimaryDisplay(); } catch { display = null; }
    const area = display && display.workArea;
    if (!area || !Number.isFinite(area.width) || !Number.isFinite(area.height)) return bounds;
    const x = Math.max(area.x + 4, Math.min(area.x + area.width - bounds.width - 4, bounds.x));
    const y = Math.max(area.y + 4, Math.min(area.y + area.height - bounds.height - 4, bounds.y));
    return { x: Math.round(x), y: Math.round(y), width: bounds.width, height: bounds.height };
  }

  function keepOnScreen() {
    if (!indicator || indicator.isDestroyed() || prompt) return false;
    const bounds = indicator.getBounds();
    const fitted = fitInsideWorkArea(bounds);
    if (fitted.x === bounds.x && fitted.y === bounds.y) return false;
    indicator.setBounds(fitted);
    return true;
  }

  function createWindow() {
    if (indicator && !indicator.isDestroyed()) return indicator;
    const display = screen.getPrimaryDisplay();
    const area = display.workArea;
    const wantedX = customPosition && Number.isFinite(customPosition.x) ? customPosition.x : (area.x + Math.floor((area.width - 184) / 2));
    const wantedY = customPosition && Number.isFinite(customPosition.y) ? customPosition.y : (area.y + area.height - 52);
    const { x: initialX, y: initialY } = fitInsideWorkArea({ x: wantedX, y: wantedY, width: 184, height: 36 });
    indicator = new BrowserWindow({
      title: 'Syllorbit', width: 184, height: 36,
      x: initialX, y: initialY,
      // A Mac "panel" may float over full-screen apps without taking focus.
      ...(process.platform === 'darwin' ? { type: 'panel', fullscreenable: false } : {}),
      show: false, frame: false, transparent: true, alwaysOnTop: true,
      skipTaskbar: true, resizable: false, movable: true, focusable: false,
      hasShadow: false, backgroundColor: '#00000000',
      // A Windows "tool window" never gets a taskbar button or an Alt+Tab
      // entry. skipTaskbar alone is forgotten when the taskbar restarts.
      ...(process.platform === 'win32' ? { type: 'toolbar' } : {}),
      webPreferences: { preload: preloadPath, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    // On the Mac the bar stays visible on every desktop and above full-screen apps.
    if (process.platform === 'darwin') {
      keepAboveFullScreen(indicator);
    }
    setMouseInteractive(false);
    const created = indicator;
    // The bar is part of the app, not a window to close: only the app
    // closing it, or the app quitting, may take it away.
    created.on('close', event => { if (!closing && !isQuitting()) event?.preventDefault?.(); });
    created.on('closed', () => {
      if (indicator === created) indicator = null;
      // If it is lost anyway while it should be on screen, bring it back.
      if (closing || isQuitting() || mode === 'hidden') return;
      const revive = () => { if (indicator || closing || isQuitting() || mode === 'hidden') return; try { applyMode(mode); } catch { /* the app is shutting down */ } };
      if (typeof setTimeoutFn === 'function') setTimeoutFn(revive, 300)?.unref?.(); else revive();
    });
    // The bar is a drag handle, so Windows treats a right-click on it as a
    // title-bar click; show the bar's own menu instead of the system one.
    indicator.on('system-context-menu', event => {
      event?.preventDefault?.();
      requestMenu();
    });
    indicator.webContents?.on('did-finish-load', () => { sendVariant(); sendUpdate(); });
    indicator.loadFile(filePath);
    indicator.on('moved', () => {
      // The window is larger while a card is shown; that is not a user move.
      if (!indicator || indicator.isDestroyed() || prompt) return;
      const bounds = indicator.getBounds();
      customPosition = { x: bounds.x, y: bounds.y };
      if (settings && typeof settings.update === 'function') {
        settings.update({ floatingBarPosition: customPosition }).catch(() => {});
      }
    });
    return indicator;
  }

  function setMouseInteractive(interactive) {
    if (!indicator || indicator.isDestroyed()) return;
    const keepInteractive = mode === 'recording' || (mode === 'resting' && hovered && interactive);
    pointerInteractive = keepInteractive;
    if (typeof indicator.setIgnoreMouseEvents === 'function') {
      if (keepInteractive) indicator.setIgnoreMouseEvents(false);
      else indicator.setIgnoreMouseEvents(true);
    }
  }

  function setWidthCentered(width) {
    if (!indicator || indicator.isDestroyed()) return;
    const bounds = indicator.getBounds();
    if (bounds.width === width) return;
    const center = bounds.x + bounds.width / 2;
    indicator.setBounds({ x: Math.round(center - width / 2), y: bounds.y, width, height: bounds.height });
  }

  function pointInsideExpandedBar(point) {
    if (!indicator || indicator.isDestroyed() || !point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
    const bounds = indicator.getBounds();
    const margin = 5;
    return point.x >= bounds.x - margin && point.x <= bounds.x + bounds.width + margin && point.y >= bounds.y - margin && point.y <= bounds.y + bounds.height + margin;
  }

  function pollHover() {
    if (prompt || mode !== 'resting' || !indicator || indicator.isDestroyed() || typeof screen.getCursorScreenPoint !== 'function') return false;
    let point;
    try { point = screen.getCursorScreenPoint(); } catch { return false; }
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
    const bounds = indicator.getBounds();
    let inside = false;
    if (hovered) inside = pointInsideExpandedBar(point);
    else {
      const centerX = bounds.x + bounds.width / 2;
      const centerY = bounds.y + bounds.height / 2;
      inside = Math.abs(point.x - centerX) <= 20 && Math.abs(point.y - centerY) <= 20;
    }
    if (inside === hovered) return false;
    hovered = inside;
    setWidthCentered(hovered ? 176 : 48);
    setMouseInteractive(hovered);
    sendUpdate();
    return true;
  }

  function startHoverPolling() {
    if (hoverTimer !== null || typeof setIntervalFn !== 'function') return;
    hoverTimer = setIntervalFn(pollHover, hoverPollMs);
    hoverTimer?.unref?.();
  }

  function stopHoverPolling() {
    if (hoverTimer === null) return;
    clearIntervalFn(hoverTimer);
    hoverTimer = null;
  }

  function workAreaFor(bounds) {
    const display = typeof screen.getDisplayMatching === 'function' ? screen.getDisplayMatching(bounds) : screen.getPrimaryDisplay();
    return (display && display.workArea) || screen.getPrimaryDisplay().workArea;
  }

  function present(entry) {
    const win = createWindow();
    if (mode === 'hidden') followCursorDisplay();
    stopHoverPolling();
    hovered = false;
    const bounds = win.getBounds();
    const area = workAreaFor(bounds);
    const center = bounds.x + bounds.width / 2;
    // The card opens above the bar, or below it when the bar sits at the top.
    const above = bounds.y - PROMPT_EXTRA >= area.y;
    const x = Math.max(area.x + 4, Math.min(area.x + area.width - PROMPT_WIDTH - 4, Math.round(center - PROMPT_WIDTH / 2)));
    prompt = { ...entry, entry, side: above ? 'above' : 'below', restore: { center, y: bounds.y }, timer: null };
    win.setBounds({ x, y: above ? bounds.y - PROMPT_EXTRA : bounds.y, width: PROMPT_WIDTH, height: BAR_HEIGHT + PROMPT_EXTRA });
    pointerInteractive = true;
    if (typeof win.setIgnoreMouseEvents === 'function') win.setIgnoreMouseEvents(false);
    if (entry.timeoutMs > 0 && typeof setTimeoutFn === 'function') {
      prompt.timer = setTimeoutFn(() => { const gone = clearPrompt(); if (gone?.sticky && stuck === gone.entry) stuck = null; gone?.onDismiss?.('timeout'); restoreStuck(); }, entry.timeoutMs);
      prompt.timer?.unref?.();
    }
    sendUpdate();
    if (!win.isVisible?.()) { win.showInactive(); keepAboveFullScreen(win); }
    return true;
  }

  // Removes the card and gives the window its bar size back.
  function clearPrompt() {
    if (!prompt) return null;
    const gone = prompt;
    prompt = null;
    if (gone.timer !== null) clearTimeoutFn(gone.timer);
    if (indicator && !indicator.isDestroyed()) {
      const width = mode === 'resting' ? 48 : 184;
      indicator.setBounds({ x: Math.round(gone.restore.center - width / 2), y: gone.restore.y, width, height: BAR_HEIGHT });
      if (mode === 'hidden') { pointerInteractive = false; indicator.setIgnoreMouseEvents?.(true); indicator.hide(); }
      else if (mode === 'resting') { setMouseInteractive(false); startHoverPolling(); }
      sendUpdate();
    }
    return gone;
  }

  // Puts the sticky card back once nothing else is using the bar.
  function restoreStuck() {
    if (!stuck || prompt || pending || mode === 'recording' || mode === 'processing') return false;
    try { present(stuck); return true; } catch { return false; }
  }

  // Ends the sticky card for good (the alarm was stopped some other way).
  function endSticky() {
    if (!stuck) return false;
    const entry = stuck;
    stuck = null;
    if (pending === entry) pending = null;
    if (prompt && prompt.entry === entry) clearPrompt();
    return true;
  }

  function showPrompt(input, { timeoutMs = 20000, sticky = false } = {}) {
    if (!input || typeof input.title !== 'string' || !input.title.trim()) throw new Error('Invalid indicator prompt');
    const entry = {
      title: input.title.trim().slice(0, 80),
      body: typeof input.body === 'string' ? input.body.trim().slice(0, 200) : '',
      accept: typeof input.accept === 'string' && typeof input.onAccept === 'function' ? input.accept.trim().slice(0, 24) : '',
      onAccept: typeof input.onAccept === 'function' ? input.onAccept : null,
      other: typeof input.other === 'string' && typeof input.onOther === 'function' ? input.other.trim().slice(0, 24) : '',
      onOther: typeof input.onOther === 'function' ? input.onOther : null,
      onDismiss: typeof input.onDismiss === 'function' ? input.onDismiss : null,
      timeoutMs: Number.isFinite(timeoutMs) ? Math.max(0, timeoutMs) : 20000,
      sticky: sticky === true,
    };
    if (entry.sticky) stuck = entry;
    // Never cover a dictation in progress: wait until the bar is free.
    if (mode === 'recording' || mode === 'processing') { if (!entry.sticky) pending = entry; return 'queued'; }
    clearPrompt();
    present(entry);
    return 'shown';
  }

  function dismissPrompt() {
    pending = null;
    const cleared = Boolean(clearPrompt());
    restoreStuck();
    return cleared;
  }

  function setMode(next) {
    if (!MODES.has(next)) throw new Error('Invalid recording indicator state');
    wantsRest = next === 'resting';
    if (wantsRest && Date.now() < restHiddenUntil) next = 'hidden';
    if (said) {
      // The result stays readable for its moment, but never delays a new dictation.
      if (next === 'resting' || next === 'hidden') { said.next = next; return next; }
      clearTimeoutFn(said.timer); said = null;
    }
    const busy = next === 'recording' || next === 'processing';
    // A card steps aside for a recording and returns when the bar is free.
    const shown = clearPrompt();
    // The sticky card is kept on its own, so it is never queued twice.
    const carried = shown && shown.entry === stuck ? null : shown;
    if (carried && busy && !pending) pending = carried;
    const result = applyMode(next);
    const again = busy ? null : (carried || pending);
    if (again) { if (again === pending || !carried) pending = null; present(again); }
    else restoreStuck();
    return result;
  }

  function applyMode(next) {
    const previousMode = mode;
    mode = next;
    if (mode === 'hidden') {
      hovered = false;
      stopHoverPolling();
      pointerInteractive = false;
      if (indicator && !indicator.isDestroyed()) { setMouseInteractive(false); indicator.hide(); }
      return mode;
    }
    const win = createWindow();
    if (previousMode !== next && (previousMode === 'hidden' || mode === 'recording')) followCursorDisplay();
    if (mode === 'resting') {
      hovered = (previousMode === 'recording' || previousMode === 'processing') && pointInsideExpandedBar(screen.getCursorScreenPoint?.());
      setWidthCentered(hovered ? 176 : 48);
      setMouseInteractive(hovered);
      startHoverPolling();
    } else if (mode === 'processing') {
      stopHoverPolling();
      hovered = false;
      setWidthCentered(108);
      setMouseInteractive(false);
    } else {
      stopHoverPolling();
      hovered = false;
      setWidthCentered(184);
      setMouseInteractive(mode === 'recording');
    }
    keepOnScreen();
    sendUpdate();
    if (!win.isVisible?.()) { win.showInactive(); keepAboveFullScreen(win); }
    return mode;
  }

  /** Shows how a dictation ended ("Paste requested in Notepad") for a moment. */
  function say(text, ms = 2400) {
    if (typeof text !== 'string' || !text.trim() || mode !== 'processing' || prompt || !indicator || indicator.isDestroyed()) return false;
    if (said) clearTimeoutFn(said.timer);
    const words = text.trim().slice(0, 48);
    said = { text: words, next: said?.next || 'resting', timer: null };
    said.timer = setTimeoutFn(() => { const next = said?.next || 'resting'; said = null; try { setMode(next); } catch { /* the bar was closed */ } }, ms);
    said.timer?.unref?.();
    setWidthCentered(Math.min(340, 48 + Math.ceil(words.length * 7)));
    keepOnScreen();
    sendUpdate();
    return true;
  }

  function setElapsed(value) {
    if (!Number.isFinite(value) || value < 0) return;
    elapsed = Math.floor(value);
    sendUpdate();
  }

  function setLevel(value) {
    if (!Number.isFinite(value)) return;
    level = Math.max(0, Math.min(1, value));
    sendUpdate();
  }

  function setTheme(value) {
    if (value !== 'light' && value !== 'dark') return;
    theme = 'dark';
    sendUpdate();
  }

  function setAICommandEnabled(value) {
    if (typeof value !== 'boolean') throw new Error('Invalid AI command indicator preference');
    aiCommandEnabled = value;
    sendUpdate();
  }

  // Short label for the language chip ("AUTO", "EN", "HI"); empty hides it.
  function setLanguage(value) {
    const next = typeof value === 'string' ? value.slice(0, 5).toUpperCase() : '';
    if (next === language) return language;
    language = next;
    sendUpdate();
    return language;
  }

  function setVariant(value) {
    if (value !== 'dictation' && value !== 'command') throw new Error('Invalid recording indicator variant');
    if (variant === value) return variant;
    variant = value;
    sendVariant();
    return variant;
  }

  function snapToNearestEdge() {
    if (!indicator || indicator.isDestroyed()) return false;
    const bounds = indicator.getBounds();
    const display = screen.getDisplayMatching ? screen.getDisplayMatching(bounds) : screen.getPrimaryDisplay();
    const area = display.workArea;
    const width = bounds.width;
    const height = bounds.height;
    const minX = area.x + 12;
    const maxX = area.x + area.width - width - 12;
    const minY = area.y + 10;
    const maxY = area.y + area.height - height - 10;
    const x = Math.max(minX, Math.min(maxX, bounds.x));
    const y = Math.max(minY, Math.min(maxY, bounds.y));
    const choices = [
      { distance: Math.abs(x - minX), x: minX, y },
      { distance: Math.abs(x - maxX), x: maxX, y },
      { distance: Math.abs(y - minY), x, y: minY },
      { distance: Math.abs(y - maxY), x, y: maxY },
    ].sort((a, b) => a.distance - b.distance);
    indicator.setBounds({ x: choices[0].x, y: choices[0].y, width, height });
    return true;
  }

  function acceptsSender(sender) { return !!indicator && !indicator.isDestroyed() && indicator.webContents === sender; }
  // "Hide for an hour": the bar stays away while idle, and still appears
  // for a recording or a card.
  function showAtRest() {
    restHiddenUntil = 0;
    if (restTimer !== null) { clearTimeoutFn(restTimer); restTimer = null; }
    if (mode === 'hidden' && wantsRest) setMode('resting');
    return mode;
  }

  function hideAtRest(ms = 60 * 60 * 1000) {
    if (!Number.isFinite(ms) || ms <= 0) return showAtRest();
    restHiddenUntil = Date.now() + ms;
    if (restTimer !== null) clearTimeoutFn(restTimer);
    restTimer = setTimeoutFn(() => { restTimer = null; showAtRest(); }, ms);
    restTimer?.unref?.();
    if (mode === 'resting') setMode('resting');
    return mode;
  }

  // One right-click can arrive twice (from Windows and from the page), so a
  // second request straight after the first is dropped.
  let lastMenuAt = 0;
  function requestMenu() {
    if (mode !== 'resting' && mode !== 'recording') return false;
    const at = Date.now();
    if (at - lastMenuAt < 400) return true;
    lastMenuAt = at;
    onAction('menu');
    return true;
  }

  // Opens a native menu on the bar. The bar never takes focus, so the app
  // being typed into keeps it.
  function popupMenu(menu) {
    if (!menu || typeof menu.popup !== 'function' || !indicator || indicator.isDestroyed()) return false;
    try { menu.popup({ window: indicator }); return true; } catch { return false; }
  }

  function handleAction(sender, action) {
    if (!acceptsSender(sender) || !['start', 'ask-ai', 'notes', 'text-menu', 'stop', 'cancel', 'snap', 'language', 'menu', 'prompt-accept', 'prompt-other', 'prompt-dismiss'].includes(action)) return false;
    if (action === 'prompt-other' && !prompt?.other) return false;
    if (action === 'prompt-accept' || action === 'prompt-other' || action === 'prompt-dismiss') {
      const gone = clearPrompt();
      if (!gone) return false;
      if (gone.sticky && stuck === gone.entry) stuck = null;
      if (action === 'prompt-accept') gone.onAccept?.(); else if (action === 'prompt-other') gone.onOther?.(); else gone.onDismiss?.('dismissed');
      restoreStuck();
      return true;
    }
    if (action === 'snap') return snapToNearestEdge();
    if (action === 'menu') return requestMenu();
    if ((action === 'start' || action === 'ask-ai' || action === 'notes' || action === 'text-menu' || action === 'language') && mode !== 'resting') return false;
    if ((action === 'stop' || action === 'cancel') && mode !== 'recording') return false;
    onAction(action);
    return true;
  }

  function loadPosition(pos) {
    if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
      customPosition = { x: pos.x, y: pos.y };
      if (indicator && !indicator.isDestroyed()) {
        const bounds = indicator.getBounds();
        indicator.setBounds(fitInsideWorkArea({ x: customPosition.x, y: customPosition.y, width: bounds.width, height: bounds.height }));
      }
    }
  }

  function close() {
    if (said) { clearTimeoutFn(said.timer); said = null; }
    if (restTimer !== null) { clearTimeoutFn(restTimer); restTimer = null; }
    restHiddenUntil = 0;
    if (prompt && prompt.timer !== null) clearTimeoutFn(prompt.timer);
    prompt = null;
    pending = null;
    stuck = null;
    mode = 'hidden';
    hovered = false;
    stopHoverPolling();
    if (indicator && !indicator.isDestroyed()) { closing = true; try { indicator.close(); } finally { closing = false; } }
    indicator = null;
  }

  return Object.freeze({ say, showPrompt, dismissPrompt, endSticky, hasStickyPrompt: () => Boolean(stuck), getPrompt: promptView, hasPendingPrompt: () => Boolean(pending), setMode, setElapsed, setLevel, setTheme, setAICommandEnabled, setLanguage, setVariant, getVariant: () => variant, followCursorDisplay, snapToNearestEdge, acceptsSender, handleAction, pollHover, close, loadPosition, getCustomPosition: () => customPosition, getMode: () => mode, hideAtRest, showAtRest, popupMenu, isHiddenAtRest: () => Date.now() < restHiddenUntil, getHovered: () => hovered, isPointerInteractive: () => pointerInteractive });
}

module.exports = { MODES, createRecordingIndicator };

// macOS forgets these when a window is shown again, so they are set each time.
function keepAboveFullScreen(win) {
  if (process.platform !== 'darwin') return;
  try { win.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true, skipTransformProcessType: true }); win.setAlwaysOnTop?.(true, 'screen-saver', 1); } catch { /* older macOS */ }
}
