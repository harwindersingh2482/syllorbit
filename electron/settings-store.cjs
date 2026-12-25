const path = require('node:path');
const { createHash } = require('node:crypto');

const ALLOWED = new Set(['microphoneId', 'meetingAutoStart', 'shortcut', 'shortcutMode', 'language', 'formatting', 'theme', 'vocabulary', 'personalInstructions', 'saveRecordings', 'saveHistory', 'retentionDays', 'aiCommandShortcutEnabled', 'aiCommandSilenceSeconds', 'spokenEmojisEnabled', 'launchAtLogin', 'closeToTray', 'showFloatingBarAtRest', 'muteSystemAudioWhileRecording', 'transcriptionEngine', 'transcriptionProviderId', 'localModel', 'aiProviderId', 'removeFillers', 'voiceCommands', 'snippets', 'replacements', 'appStyles', 'pasteLastShortcutEnabled', 'floatingBarPosition', 'dictationShortcutKey', 'aiCommandShortcutKey', 'autoCorrectTerms', 'micNoiseSuppression', 'preferredLanguages', 'cloudTranscriptionModel', 'pauseLayout', 'pauseSeconds', 'pauseMode', 'pauseAdaptive', 'dictationTrace', 'termRepair', 'autoLists', 'knownTerms', 'aiBackupModel', 'pronunciations', 'qualityReview', 'backtrack', 'autoLearnWords', 'contextAwareness', 'contextToAI', 'developerMode', 'escToCancel', 'doubleTapHandsFree', 'styleSamples', 'transforms', 'transformShortcutEnabled', 'defaultTransformId', 'undoAIShortcutEnabled', 'scratchpadShortcutEnabled', 'meetingDetection', 'meetingLiveTranscript', 'meetingDeleteAudio', 'meetingAudioRule', 'meetingAudioDays', 'meetingComputerSound', 'learnedWords', 'gpuAcceleration', 'keepEverythingLocal', 'pinnedTools', 'checkForUpdates','autoDownload','installOnExit','updateNotifications']);
const LANGUAGES = new Set(require('./languages.cjs').LANGUAGE_CODES);
const FORMATTING = new Set(['raw', 'clean', 'professional']);
const THEMES = new Set(['system', 'dark', 'light']);
const RETENTION_DAYS = [0, 1, 7, 30, 90, 365];
// What Harvionyx Flow did before these settings existed. Applied only when an
// existing settings file has no explicit value, so an upgrade changes nothing.
const LEGACY_DEFAULTS = Object.freeze({ saveRecordings: true, theme: 'dark', meetingComputerSound: 'ask' });
const DEFAULTS = Object.freeze({ microphoneId: '', meetingAutoStart: false, shortcut: 'CapsLock', shortcutMode: 'hold', language: 'auto', formatting: 'clean', theme: 'system', vocabulary: [], personalInstructions: '', saveRecordings: false, saveHistory: true, retentionDays: 0, aiCommandShortcutEnabled: false, aiCommandSilenceSeconds: 3, spokenEmojisEnabled: true, launchAtLogin: false, closeToTray: true, showFloatingBarAtRest: false, muteSystemAudioWhileRecording: true, transcriptionEngine: 'local', transcriptionProviderId: '', localModel: 'small', aiProviderId: '', removeFillers: true, voiceCommands: true, snippets: [], replacements: [], appStyles: { messaging: 'formal', work: 'formal', email: 'formal', other: 'formal' }, pasteLastShortcutEnabled: true, floatingBarPosition: null, dictationShortcutKey: 'CapsLock', aiCommandShortcutKey: 'Shift+CapsLock', autoCorrectTerms: true, micNoiseSuppression: false, preferredLanguages: [], cloudTranscriptionModel: '', pauseLayout: 'paragraphs', pauseMode: 'smart', pauseSeconds: 1.1, pauseAdaptive: true, dictationTrace: false, termRepair: true, autoLists: true, knownTerms: true, aiBackupModel: '', pronunciations: [], qualityReview: false, backtrack: true, autoLearnWords: true, contextAwareness: true, contextToAI: false, developerMode: true, escToCancel: true, doubleTapHandsFree: true, styleSamples: { messaging: [], work: [], email: [], other: [] }, transforms: [], transformShortcutEnabled: true, defaultTransformId: 'polish', undoAIShortcutEnabled: true, scratchpadShortcutEnabled: true, meetingDetection: true, meetingLiveTranscript: true, meetingDeleteAudio: false, meetingAudioRule: 'keep', meetingAudioDays: 0, meetingComputerSound: 'off', learnedWords: [], gpuAcceleration: true, keepEverythingLocal: false, pinnedTools: [], checkForUpdates: true, autoDownload:true, installOnExit:true, updateNotifications:true });
const ENGINES = new Set(['local', 'cloud']);
const { LOCAL_MODELS } = require('./local-models.cjs');
const STYLE_VALUES = new Set(['formal', 'casual', 'very-casual', 'excited']);
const STYLE_CATEGORIES = ['messaging', 'work', 'email', 'other'];

function validProviderId(value) {
  return typeof value === 'string' && value.length <= 64 && (!value || /^[A-Za-z0-9_-]+$/.test(value));
}

function validateWordTools(settings) {
  if (!Array.isArray(settings.snippets) || settings.snippets.length > 100 || settings.snippets.some(item => !item || typeof item !== 'object' || typeof item.trigger !== 'string' || !item.trigger.trim() || item.trigger.trim().length > 80 || typeof item.expansion !== 'string' || !item.expansion.trim() || item.expansion.length > 4000)) throw new Error('Invalid snippets');
  if (!Array.isArray(settings.replacements) || settings.replacements.length > 200 || settings.replacements.some(item => !item || typeof item !== 'object' || typeof item.from !== 'string' || !item.from.trim() || item.from.trim().length > 80 || typeof item.to !== 'string' || item.to.length > 200)) throw new Error('Invalid word replacements');
  const snippets = [...new Map(settings.snippets.map(item => [item.trigger.trim().toLocaleLowerCase(), { trigger: item.trigger.trim(), expansion: item.expansion }])).values()];
  const replacements = [...new Map(settings.replacements.map(item => [item.from.trim().toLocaleLowerCase(), { from: item.from.trim(), to: item.to }])).values()];
  return { snippets, replacements };
}

function validatePersonalisation(settings) {
  const samples = settings.styleSamples;
  if (!samples || typeof samples !== 'object' || Array.isArray(samples) || Object.keys(samples).some(key => !STYLE_CATEGORIES.includes(key))) throw new Error('Invalid writing samples');
  const styleSamples = {};
  for (const key of STYLE_CATEGORIES) {
    const list = samples[key] === undefined ? [] : samples[key];
    if (!Array.isArray(list) || list.length > 3 || list.some(item => typeof item !== 'string' || item.length > 1500)) throw new Error('Invalid writing samples');
    styleSamples[key] = list.map(item => item.trim()).filter(Boolean);
  }
  if (!Array.isArray(settings.transforms) || settings.transforms.length > 20 || settings.transforms.some(item => !item || typeof item !== 'object' || typeof item.id !== 'string' || !/^custom-[A-Za-z0-9_-]{1,40}$/.test(item.id) || typeof item.name !== 'string' || !item.name.trim() || item.name.length > 40 || typeof item.prompt !== 'string' || !item.prompt.trim() || item.prompt.length > 1000)) throw new Error('Invalid transforms');
  const transforms = [...new Map(settings.transforms.map(item => [item.id, { id: item.id, name: item.name.trim(), prompt: item.prompt.trim() }])).values()];
  if (typeof settings.defaultTransformId !== 'string' || !/^[A-Za-z0-9_-]{1,48}$/.test(settings.defaultTransformId)) throw new Error('Invalid default transform');
  if (!Array.isArray(settings.learnedWords) || settings.learnedWords.length > 50 || settings.learnedWords.some(item => !item || typeof item !== 'object' || typeof item.from !== 'string' || !item.from.trim() || item.from.length > 80 || typeof item.to !== 'string' || !item.to.trim() || item.to.length > 80 || !Number.isFinite(item.at))) throw new Error('Invalid learned words');
  const learnedWords = settings.learnedWords.map(item => ({ from: item.from.trim(), to: item.to.trim(), at: item.at, app: typeof item.app === 'string' ? item.app.slice(0, 80) : '' }));
  return { styleSamples, transforms, defaultTransformId: settings.defaultTransformId, learnedWords };
}

function validAccelerator(value) {
  return typeof value === 'string' && value.length <= 80 && /^[A-Za-z0-9+]+$/.test(value) && !value.startsWith('+') && !value.endsWith('+');
}

function validate(settings) {
  if (!['hold', 'toggle'].includes(settings.shortcutMode) || !validAccelerator(settings.shortcut)) throw new Error('Unsupported shortcut');
  if (settings.shortcut === 'CapsLock' && settings.shortcutMode === 'toggle') throw new Error('Shortcut rule: Caps Lock cannot be used in toggle mode; toggle mode requires another accelerator');
  if (!LANGUAGES.has(settings.language)) throw new Error('Unsupported language');
  if (!FORMATTING.has(settings.formatting)) throw new Error('Unsupported formatting mode');
  if (!THEMES.has(settings.theme)) throw new Error('Unsupported theme');
  if (typeof settings.saveRecordings !== 'boolean') throw new Error('Invalid recording privacy setting');
  if (typeof settings.saveHistory !== 'boolean') throw new Error('Invalid history privacy setting');
  if (!RETENTION_DAYS.includes(settings.retentionDays) || !RETENTION_DAYS.includes(settings.meetingAudioDays)) throw new Error('Invalid retention period');
  if (!['keep', 'after-transcript', 'after-notes'].includes(settings.meetingAudioRule) || !['on', 'off', 'ask'].includes(settings.meetingComputerSound)) throw new Error('Invalid meeting setting');
  if (typeof settings.aiCommandShortcutEnabled !== 'boolean') throw new Error('Invalid AI command shortcut setting');
  if (![0, 1, 1.5, 2, 3, 5].includes(settings.aiCommandSilenceSeconds)) throw new Error('Invalid AI command silence duration');
  if (typeof settings.spokenEmojisEnabled !== 'boolean') throw new Error('Invalid spoken emoji setting');
  if (typeof settings.launchAtLogin !== 'boolean' || typeof settings.closeToTray !== 'boolean' || typeof settings.showFloatingBarAtRest !== 'boolean' || typeof settings.muteSystemAudioWhileRecording !== 'boolean') throw new Error('Invalid Windows background behavior settings');
  if (typeof settings.personalInstructions !== 'string' || settings.personalInstructions.length > 2000) throw new Error('Personal instructions are too long');
  if (!Array.isArray(settings.vocabulary) || settings.vocabulary.length > 200 || settings.vocabulary.some(item => typeof item !== 'string' || !item.trim() || item.trim().length > 80)) throw new Error('Invalid custom vocabulary');
  const vocabulary = [...new Map(settings.vocabulary.map(item => [item.trim().toLocaleLowerCase(), item.trim()])).values()];
  if (!ENGINES.has(settings.transcriptionEngine) || !validProviderId(settings.transcriptionProviderId)) throw new Error('Invalid transcription engine setting');
  if (!LOCAL_MODELS.has(settings.localModel)) throw new Error('Unsupported local model');
  if (!validProviderId(settings.aiProviderId)) throw new Error('Invalid AI provider setting');
  if (typeof settings.removeFillers !== 'boolean' || typeof settings.voiceCommands !== 'boolean' || typeof settings.pasteLastShortcutEnabled !== 'boolean') throw new Error('Invalid dictation cleanup setting');
  if (!settings.appStyles || typeof settings.appStyles !== 'object' || Array.isArray(settings.appStyles) || Object.keys(settings.appStyles).some(key => !STYLE_CATEGORIES.includes(key)) || STYLE_CATEGORIES.some(key => !STYLE_VALUES.has(settings.appStyles[key]))) throw new Error('Invalid writing style setting');
  if (settings.floatingBarPosition !== null && settings.floatingBarPosition !== undefined) {
    if (typeof settings.floatingBarPosition !== 'object' || Array.isArray(settings.floatingBarPosition) || !Number.isFinite(settings.floatingBarPosition.x) || !Number.isFinite(settings.floatingBarPosition.y)) throw new Error('Invalid floating bar position');
  }
  if (typeof settings.microphoneId !== 'string' || settings.microphoneId.length > 512) throw new Error('Invalid microphone setting');
  if (typeof settings.dictationShortcutKey !== 'string' || settings.dictationShortcutKey.length > 80) throw new Error('Invalid dictation shortcut key');
  if (typeof settings.aiCommandShortcutKey !== 'string' || settings.aiCommandShortcutKey.length > 80) throw new Error('Invalid AI command shortcut key');
  if (typeof settings.autoCorrectTerms !== 'boolean' || typeof settings.micNoiseSuppression !== 'boolean') throw new Error('Invalid recognition setting');
  if (!Array.isArray(settings.preferredLanguages) || settings.preferredLanguages.length > 5 || settings.preferredLanguages.some(code => code === 'auto' || !LANGUAGES.has(code))) throw new Error('Invalid preferred languages');
  if (typeof settings.cloudTranscriptionModel !== 'string' || settings.cloudTranscriptionModel.length > 128 || !/^[A-Za-z0-9._:/-]*$/.test(settings.cloudTranscriptionModel)) throw new Error('Invalid cloud transcription model');
  for (const key of ['qualityReview', 'backtrack', 'autoLearnWords', 'contextAwareness', 'contextToAI', 'developerMode', 'escToCancel', 'doubleTapHandsFree', 'transformShortcutEnabled', 'undoAIShortcutEnabled', 'scratchpadShortcutEnabled', 'meetingDetection', 'meetingLiveTranscript', 'meetingDeleteAudio', 'meetingAutoStart', 'gpuAcceleration', 'keepEverythingLocal', 'checkForUpdates','autoDownload','installOnExit','updateNotifications']) {
    if (typeof settings[key] !== 'boolean') throw new Error(`Invalid ${key} setting`);
  }
  if (!Array.isArray(settings.pinnedTools) || settings.pinnedTools.length > 12 || settings.pinnedTools.some(id => typeof id !== 'string' || !/^[a-z-]{2,20}$/.test(id))) throw new Error('Invalid pinned tools');
  if (!['paragraphs','lines','bullets','numbered','off'].includes(settings.pauseLayout)) throw new Error('Invalid pause layout');
  if (!['smart','strict'].includes(settings.pauseMode)) throw new Error('Invalid pause mode');
  if (!Number.isFinite(settings.pauseSeconds) || settings.pauseSeconds < 0.3 || settings.pauseSeconds > 4) throw new Error('Invalid pause duration');
  for (const key of ['pauseAdaptive', 'dictationTrace', 'termRepair', 'autoLists', 'knownTerms']) if (typeof settings[key] !== 'boolean') throw new Error(`Invalid ${key} setting`);
  if (typeof settings.aiBackupModel !== 'string' || settings.aiBackupModel.length > 128 || !/^[A-Za-z0-9._:/@-]*$/.test(settings.aiBackupModel)) throw new Error('Invalid backup model');
  const pronunciations = validatePronunciations(settings.pronunciations);
  const preferredLanguages = [...new Set(settings.preferredLanguages)];
  const { snippets, replacements } = validateWordTools(settings);
  const appStyles = Object.fromEntries(STYLE_CATEGORIES.map(key => [key, settings.appStyles[key]]));
  const { styleSamples, transforms, defaultTransformId, learnedWords } = validatePersonalisation(settings);
  return { ...settings, vocabulary, pronunciations, preferredLanguages, snippets, replacements, appStyles, styleSamples, transforms, defaultTransformId, learnedWords, floatingBarPosition: settings.floatingBarPosition ?? null, dictationShortcutKey: settings.dictationShortcutKey || 'CapsLock', aiCommandShortcutKey: settings.aiCommandShortcutKey || 'Shift+CapsLock' };
}

// What the recogniser wrote when the user said a dictionary term (taught by
// voice or learned from a correction). Used to recognise the term next time.
function validatePronunciations(value) {
  if (!Array.isArray(value) || value.length > 300) throw new Error('Invalid pronunciations');
  const seen = new Set();
  const list = [];
  for (const item of value) {
    if (!item || typeof item !== 'object' || typeof item.term !== 'string' || !item.term.trim() || item.term.length > 80 || !Array.isArray(item.heard) || item.heard.length > 12 || item.heard.some(text => typeof text !== 'string' || !text.trim() || text.length > 80)) throw new Error('Invalid pronunciations');
    const term = item.term.trim();
    if (seen.has(term.toLowerCase())) continue;
    seen.add(term.toLowerCase());
    const heard = [...new Set(item.heard.map(text => text.trim()))];
    if (heard.length) list.push({ term, heard });
  }
  return list;
}

const isPlainObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

// Used when a settings file cannot be read at all, and for a switch whose own
// value is damaged: nothing goes online, nothing starts or installs by itself.
const RECOVERY_VALUES = Object.freeze({ keepEverythingLocal: true, contextAwareness: false, contextToAI: false, meetingAutoStart: false, meetingDetection: false, launchAtLogin: false, checkForUpdates: false, autoDownload: false, installOnExit: false });

// Fills in what an older version did not write yet.
function migrate(saved) {
  const migrated = { ...DEFAULTS, ...LEGACY_DEFAULTS, ...saved };
  if (isPlainObject(saved.appStyles)) migrated.appStyles = { ...DEFAULTS.appStyles, ...saved.appStyles };
  if (isPlainObject(saved.styleSamples)) migrated.styleSamples = { ...DEFAULTS.styleSamples, ...saved.styleSamples };
  // The earlier on/off switch deleted audio once processing ended.
  if (!Object.hasOwn(saved, 'meetingAudioRule') && saved.meetingDeleteAudio === true) migrated.meetingAudioRule = 'after-notes';
  if (!Object.hasOwn(saved, 'shortcutMode')) migrated.shortcutMode = migrated.shortcut === 'CapsLock' ? 'hold' : 'toggle';
  return migrated;
}

// Keeps every choice that is still valid and replaces only the rest. A valid
// choice is never reset because of a different, damaged one: switching off
// history or audio here would silently lose what the user says next.
function recover(saved) {
  if (!isPlainObject(saved)) return validate({ ...DEFAULTS, ...RECOVERY_VALUES });
  const migrated = migrate(saved);
  const unknown = Object.fromEntries(Object.entries(saved).filter(([key]) => !ALLOWED.has(key)));
  let result = validate({ ...unknown, ...DEFAULTS });
  const accept = patch => { try { result = validate({ ...result, ...patch }); return true; } catch { return false; } };
  // The shortcut and its mode are only valid together.
  const { shortcut, shortcutMode } = migrated;
  if (!accept({ shortcut, shortcutMode })) accept({ shortcut, shortcutMode: shortcut === 'CapsLock' ? 'hold' : 'toggle' });
  for (const key of ALLOWED) {
    const value = migrated[key];
    if (key === 'shortcut' || key === 'shortcutMode' || accept({ [key]: value })) continue;
    if (Array.isArray(value) && Array.isArray(DEFAULTS[key])) {
      // One bad entry must not empty a whole dictionary.
      for (const item of value.slice(0, 1000)) accept({ [key]: [...result[key], item] });
    } else if (isPlainObject(value) && isPlainObject(DEFAULTS[key])) {
      for (const part of Object.keys(DEFAULTS[key])) accept({ [key]: { ...result[key], [part]: value[part] } });
    } else if (Object.hasOwn(RECOVERY_VALUES, key)) accept({ [key]: RECOVERY_VALUES[key] });
  }
  return result;
}

// What a file holds, and whether all of it could be used.
function decode(raw) {
  let saved;
  try { saved = JSON.parse(String(raw).replace(/^\uFEFF/, '')); } catch { /* not JSON */ }
  if (!isPlainObject(saved)) return { settings: recover(), problem: 'damaged' };
  try { return { settings: validate(migrate(saved)), problem: '' }; }
  catch { return { settings: recover(saved), problem: 'values' }; }
}

function createSettingsStore(filePath, io) {
  let queue = Promise.resolve();
  // The last file contents that could be used, for a moment when another
  // program (a virus scanner, a backup) holds the file.
  let lastGood = null;
  // Standard values were handed out because the file could not be opened. A
  // list built on those must not replace the real one without a copy.
  let standIn = false;
  const waits = [50, 150, 300];

  async function readState() {
    let raw;
    for (;;) {
      // Read bytes, so a copy of a damaged file is exactly the same.
      try { raw = await io.readFile(filePath); break; }
      catch (error) {
        if (error.code === 'ENOENT') return { settings: validate(DEFAULTS), problem: '' };
        if (lastGood !== null) return { settings: decode(lastGood).settings, problem: 'unreadable', error };
        const wait = waits.shift();
        if (wait === undefined) { standIn = true; return { settings: recover(), problem: 'unreadable', error }; }
        await new Promise(resolve => setTimeout(resolve, wait));
      }
    }
    const state = decode(raw);
    if (!state.problem) lastGood = raw;
    return { ...state, raw };
  }

  async function read() {
    return (await readState()).settings;
  }

  // Puts an exact copy beside the settings file. The name comes from the
  // contents, so trying again does not leave one more copy each time.
  async function keepCopy(raw) {
    const bytes = Buffer.from(raw);
    const id = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
    for (let count = 0; count < 20; count += 1) {
      const copy = `${filePath}.recovery-${id}${count ? `-${count}` : ''}.json`;
      try { await io.writeFile(copy, raw, { flag: 'wx', flush: true }); return copy; }
      catch (error) {
        if (error.code !== 'EEXIST') throw error;
        // An earlier attempt may have stopped halfway; only a full copy counts.
        if (bytes.equals(Buffer.from(await io.readFile(copy)))) return copy;
      }
    }
    throw new Error('The old settings file could not be copied, so nothing was changed');
  }

  async function write(settings) {
    const text = JSON.stringify(settings);
    await io.mkdir(path.dirname(filePath), { recursive: true });
    const temp = `${filePath}.${process.pid}.tmp`;
    // Flushed before the rename: otherwise a power cut can leave an empty file.
    await io.writeFile(temp, text, { encoding: 'utf8', flush: true });
    await io.rename(temp, filePath);
    lastGood = text;
    standIn = false;
  }

  function mutate(action) {
    const result = queue.then(action);
    queue = result.catch(() => undefined);
    return result;
  }

  return Object.freeze({
    get: read,
    // For the start of the app: what was wrong with the file, or null. The file
    // itself stays as it is until the user changes a setting.
    problem: () => mutate(async () => {
      const state = await readState();
      if (!state.problem) return null;
      let copy = '';
      if (state.raw !== undefined) try { copy = await keepCopy(state.raw); } catch { /* the next save tries again, and stops if it cannot */ }
      return { kind: state.problem, copy };
    }),
    update(patch) {
      if (!patch || typeof patch !== 'object' || Array.isArray(patch) || Object.keys(patch).some(key => !ALLOWED.has(key))) return Promise.reject(new Error('Unsupported settings field'));
      return mutate(async () => {
        const state = await readState();
        if (state.error) throw state.error;
        const current = state.settings;
        const merged = { ...current, ...patch };
        if (isPlainObject(patch.appStyles)) merged.appStyles = { ...current.appStyles, ...patch.appStyles };
        if (isPlainObject(patch.styleSamples)) merged.styleSamples = { ...current.styleSamples, ...patch.styleSamples };
        const next = validate(merged);
        // Never replace the only copy of a file that was not fully understood.
        if (state.raw !== undefined && (state.problem || standIn)) await keepCopy(state.raw);
        await write(next);
        return next;
      });
    },
  });
}

module.exports = { createSettingsStore, DEFAULTS, LEGACY_DEFAULTS, RETENTION_DAYS };
