// Remembers where the user was writing when a dictation started, and pastes
// only if that is still where they are. When the place has changed, or cannot
// be confirmed, the words are kept as a draft in memory instead.
//
// Windows confirms that a paste key was sent, not that the text arrived, so
// the result is always described as "paste requested".

const REASONS = Object.freeze({
  changed: { title: 'Field changed. Your draft is safe.', body: 'Click the right field first.' },
  unsure: { title: 'Field not confirmed. Your draft is safe.', body: 'Click the right field first.' },
  readonly: { title: 'This field is read-only. Your draft is safe.', body: 'Click the right field first.' },
  secret: { title: 'Password field. Your draft is safe.', body: 'Press Paste if you want it there.' },
  elevated: { title: 'Administrator window. Your draft is safe.', body: 'Copy it, then paste it yourself.' },
  failed: { title: 'Paste failed. Your draft is safe.', body: 'Click the right field first.' },
});

// 'same', 'changed' or 'unsure'. Window titles change in normal use (unread
// counts, a dot for unsaved work), so a title only decides when the app gives
// no way to identify the field itself.
function compareTargets(expected, current) {
  if (!expected || !current) return expected?.own || current?.own ? 'changed' : 'unsure';
  if (expected.own || current.own) return expected.own && current.own && expected.windowId === current.windowId ? 'same' : 'changed';
  if (!expected.process || expected.process !== current.process) return 'changed';
  if (expected.windowId && current.windowId && expected.windowId !== current.windowId) return 'changed';
  if (expected.fieldId && current.fieldId) return expected.fieldId === current.fieldId ? 'same' : 'changed';
  if (expected.fieldId || current.fieldId) return 'unsure';
  return expected.title === current.title ? 'same' : 'unsure';
}

// Where the user is writing now. Electron can go on calling its own window
// focused after another program has taken the front, so its word is not enough:
// the system has to say that this app is in front.
const createLook = ({ ownWindow, frontProcess, ownProcess, elsewhere }) => async () => {
  const own = ownWindow();
  return own && (await frontProcess()) === ownProcess ? { own: true, windowId: String(own.id) } : elsewhere();
};

// "notepad.exe" reads better as "Notepad".
const appName = value => { const name = typeof value === 'string' ? value.replace(/\.exe$/i, '').slice(0, 60) : ''; return name && name[0].toUpperCase() + name.slice(1); };

function createWritingTarget({ look, insert, onDraft = () => {}, now = Date.now, wait = ms => new Promise(resolve => setTimeout(resolve, ms)), settleMs = 350, recentMs = 3000 }) {
  let target = null; // { at, ready: Promise<destination|null> }
  let last = null; // where the last successful paste went
  let draft = null;

  const safeLook = async () => { try { return await look(); } catch { return null; } };

  // Some apps only describe their fields once they have been asked, so a first
  // answer without an editable field is asked for once more, in the same window.
  async function identify() {
    const first = await safeLook();
    if (!first || first.own || first.field === 'editable' || first.field === 'sensitive') return first;
    await wait(settleMs);
    const second = await safeLook();
    return second && second.process === first.process && second.windowId === first.windowId && second.title === first.title ? second : first;
  }

  // Called at the shortcut, and again when recording really starts in case it
  // was started another way.
  function begin({ keepRecent = false } = {}) {
    if (keepRecent && target && now() - target.at < recentMs) return target.ready;
    target = { at: now(), ready: identify() };
    return target.ready;
  }

  function fail(reason) { return Object.assign(new Error(REASONS[reason].title), { code: 'draft', reason }); }

  function check(expected, current, { verified = false } = {}) {
    const result = compareTargets(expected, current);
    if (result !== 'same') throw fail(result);
    if (current.elevated) throw fail('elevated');
    if (current.field === 'readonly' && (verified || expected.field === 'editable')) throw fail('readonly');
    return current;
  }

  function keep(text, reason) {
    draft = { id: now(), text, reason, createdAt: new Date(now()).toISOString() };
    onDraft({ ...draft, ...REASONS[reason] });
    return { inserted: false, draft: true, reason, message: REASONS[reason].title };
  }

  async function paste(text, expected, { asked = false } = {}) {
    let place = null;
    try {
      const result = await insert(text, async () => { place = check(expected, await safeLook()); if (!asked && place?.field === 'sensitive') throw fail('secret'); });
      last = place;
      draft = null;
      return { ...result, inserted: true, app: place?.own ? 'Syllorbit' : appName(place?.process) };
    } catch (error) {
      return keep(text, error?.code === 'draft' ? error.reason : 'failed');
    }
  }

  return Object.freeze({
    begin,
    // Pastes into the place captured at the start (or one given explicitly).
    async deliver(text, given) {
      const expected = given === undefined ? await (target?.ready ?? Promise.resolve(null)) : given;
      target = null;
      return paste(text, expected);
    },
    // Pastes where the user is now, because they just asked for it there.
    async deliverHere(text) {
      const here = await safeLook();
      if (!here) return keep(text, 'unsure');
      return paste(text, here, { asked: true });
    },
    async pasteDraft() { if (!draft) return { inserted: false }; const text = draft.text; return this.deliverHere(text); },
    // True while the user is still in the field that received the last paste.
    async stillAtLast() { return Boolean(last) && compareTargets(last, await safeLook()) === 'same'; },
    draft: () => (draft ? { ...draft, ...REASONS[draft.reason] } : null),
    clearDraft() { const had = Boolean(draft); draft = null; return had; },
    forget() { target = null; },
  });
}

module.exports = { REASONS, compareTargets, createLook, createWritingTarget };
