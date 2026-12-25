// Tracks the first-time setup wizard: which step the user is on, what they
// chose, and whether setup is finished. Saved after every step so setup
// resumes where it stopped if the app closes unexpectedly.
const path = require('node:path');

const ONBOARDING_VERSION = 1;
const STEP_IDS = Object.freeze(['welcome', 'data', 'microphone', 'model', 'try', 'done']);
const UPDATE_KEYS = new Set(['step', 'answers']);
// Only harmless choices are stored here. Secrets (API keys) never are.
const ANSWER_KEYS = new Set(['dataChoice', 'microphoneId', 'microphoneLabel', 'processingMode', 'providerId', 'model', 'language',
  'shortcut', 'shortcutMode', 'testPassed', 'importSummary']);

function validAnswers(answers) {
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) throw new Error('Invalid setup answer');
  const clean = {};
  for (const [key, value] of Object.entries(answers)) {
    if (!ANSWER_KEYS.has(key)) throw new Error(`Unsupported setup answer: ${key}`);
    if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) clean[key] = value;
    else if (typeof value === 'string' && value.length <= 300) clean[key] = value;
    else throw new Error(`Invalid setup answer: ${key}`);
  }
  return clean;
}

function createOnboardingState({ filePath, io, isExistingUser = async () => false, now = () => new Date() }) {
  let queue = Promise.resolve();
  let cached = null;

  async function initial() {
    const existingUser = Boolean(await isExistingUser());
    return existingUser
      ? { version: ONBOARDING_VERSION, status: 'complete', step: 'done', answers: {}, existingUser: true, announcementSeen: false, rerun: false, skipped: false, completedAt: null }
      : { version: ONBOARDING_VERSION, status: 'pending', step: STEP_IDS[0], answers: {}, existingUser: false, announcementSeen: true, rerun: false, skipped: false, completedAt: null };
  }

  async function read() {
    if (cached) return cached;
    let saved = null;
    try { saved = JSON.parse(await io.readFile(filePath, 'utf8')); }
    catch { saved = null; } // missing or corrupt: fall back to a safe starting state
    const base = await initial();
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return (cached = base);
    const status = ['pending', 'in-progress', 'complete'].includes(saved.status) ? saved.status : base.status;
    const sameVersion = saved.version === ONBOARDING_VERSION;
    let answers = {};
    try { answers = sameVersion ? validAnswers(saved.answers || {}) : {}; } catch { answers = {}; }
    cached = {
      version: ONBOARDING_VERSION,
      status,
      // Steps can change between setup versions; an unfinished older setup starts over.
      step: status === 'complete' ? 'done' : sameVersion && STEP_IDS.includes(saved.step) ? saved.step : STEP_IDS[0],
      answers,
      existingUser: typeof saved.existingUser === 'boolean' ? saved.existingUser : base.existingUser,
      announcementSeen: saved.announcementSeen === true || (typeof saved.existingUser === 'boolean' ? !saved.existingUser : !base.existingUser),
      rerun: saved.rerun === true && status !== 'complete',
      skipped: saved.skipped === true,
      completedAt: typeof saved.completedAt === 'string' ? saved.completedAt.slice(0, 40) : null,
    };
    return cached;
  }

  async function write(state) {
    await io.mkdir(path.dirname(filePath), { recursive: true });
    const temp = `${filePath}.${process.pid}.tmp`;
    await io.writeFile(temp, JSON.stringify(state, null, 2), { encoding: 'utf8' });
    await io.rename(temp, filePath);
    cached = state;
    return state;
  }

  const view = state => ({ ...state, answers: { ...state.answers }, steps: STEP_IDS,
    required: state.status !== 'complete', showAnnouncement: state.existingUser && !state.announcementSeen && state.status === 'complete' });

  function mutate(action) {
    const result = queue.then(async () => view(await write(await action(await read()))));
    queue = result.catch(() => undefined);
    return result;
  }

  return Object.freeze({
    async get() { await queue; return view(await read()); },
    // Saves the starting state on first launch, so later launches never mistake a
    // half-finished fresh install for an existing user.
    ensure() { return mutate(state => state); },
    update(patch) {
      return mutate(state => {
        if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('Invalid setup update');
        for (const key of Object.keys(patch)) if (!UPDATE_KEYS.has(key)) throw new Error(`Unsupported setup field: ${key}`);
        if ('step' in patch && !STEP_IDS.includes(patch.step)) throw new Error('Unknown setup step');
        const answers = 'answers' in patch ? validAnswers(patch.answers) : {};
        if (state.status === 'complete') return state; // finished setup is not reopened by a stray update
        return { ...state, status: 'in-progress', step: patch.step || state.step, answers: { ...state.answers, ...answers } };
      });
    },
    complete({ skipped = false } = {}) {
      return mutate(state => ({ ...state, status: 'complete', step: 'done', rerun: false, skipped: Boolean(skipped), announcementSeen: true, completedAt: now().toISOString() }));
    },
    restart() {
      return mutate(state => ({ ...state, status: 'in-progress', step: STEP_IDS[0], rerun: true, skipped: false, announcementSeen: true }));
    },
    dismissAnnouncement() { return mutate(state => ({ ...state, announcementSeen: true })); },
  });
}

module.exports = { createOnboardingState, ONBOARDING_VERSION, STEP_IDS };
