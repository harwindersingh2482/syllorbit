const fs = require('node:fs');
const path = require('node:path');

// Local Whisper models the app can download and run. Keep in sync with
// python/model_catalog.py and the list in electron/preload.cjs (the sandboxed
// preload cannot require this file).
const LOCAL_MODEL_IDS = Object.freeze(['tiny', 'base', 'small', 'small.en', 'medium', 'medium.en', 'distil-large-v3', 'large-v3-turbo']);
const LOCAL_MODELS = new Set(LOCAL_MODEL_IDS);

// These understand English only. Given Hindi they return confident English
// nonsense, so they are never used for a language they were not made for.
const ENGLISH_ONLY = new Set(['small.en', 'medium.en', 'distil-large-v3']);
// The other models, best first.
const MULTILINGUAL = ['large-v3-turbo', 'medium', 'small', 'base', 'tiny'];
// The folder each model is kept in.
const folderOf = id => ({
  'large-v3-turbo': 'models--mobiuslabsgmbh--faster-whisper-large-v3-turbo',
  'distil-large-v3': 'models--Systran--faster-distil-whisper-large-v3',
})[id] || `models--Systran--faster-whisper-${id}`;

// The same rule as is_model_cached: a model still being checked does not count.
function isDownloaded(modelDir, id) {
  const folder = path.join(modelDir, folderOf(id)), snapshots = path.join(folder, 'snapshots');
  if (fs.existsSync(path.join(folder, '.syllorbit-checking'))) return false;
  try { return fs.readdirSync(snapshots).some(name => ['config.json', 'model.bin'].every(file => fs.existsSync(path.join(snapshots, name, file)))); } catch { return false; }
}

function modelForLanguage({ model, language = 'auto', preferredLanguages = [] }, modelDir) {
  const spoken = language && language !== 'auto' ? [language] : Array.isArray(preferredLanguages) ? preferredLanguages : [];
  if (!ENGLISH_ONLY.has(model) || spoken.every(code => code === 'en')) return model;
  const better = MULTILINGUAL.find(id => isDownloaded(modelDir, id));
  if (better) return better;
  throw new Error('This speech model only understands English. Download Base, Small or Large v3 Turbo in Settings to use other languages.');
}

// Frees the space of one model. It can be downloaded again at any time.
async function removeModel(id, modelDir) {
  if (!LOCAL_MODELS.has(id)) throw new Error('Invalid model');
  await fs.promises.rm(path.join(modelDir, folderOf(id)), { recursive: true, force: true });
  return { removed: true };
}

module.exports = { ENGLISH_ONLY, folderOf, removeModel, LOCAL_MODEL_IDS, LOCAL_MODELS, modelForLanguage };
