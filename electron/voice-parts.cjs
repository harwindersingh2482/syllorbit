// The voice library asks for two packages that Syllorbit does not ship:
//   phonemizer - a second, untraceable build of eSpeak NG. Syllorbit already
//                ships one whose exact source is known, so that one is used.
//   sharp      - picture handling, which speaking text never needs.
// See docs/LICENSING_REVIEW.md. Call useOwnVoiceParts() before loading the library.
const Module = require('node:module');

let starting = null;
// The one eSpeak NG engine in the app. It is loaded on first use.
function espeak() {
  if (!starting) starting = (async () => {
    const start = (await import('@echogarden/espeak-ng-emscripten')).default;
    const module = await start();
    return new module.eSpeakNGWorker();
  })().catch(error => { starting = null; throw error; });
  return starting;
}

// Same call and same answer as the phonemizer package. This eSpeak NG build
// writes "_" between sounds, which the voice library does not expect.
async function phonemize(text, language = 'en-us') {
  const engine = await espeak();
  engine.set_voice(language);
  const result = engine.synthesize_ipa(String(text));
  return String((result && result.ipa) || '').replace(/_/g, '').split('\n').filter(Boolean);
}

function noPictures() { throw new Error('Picture handling is not part of Syllorbit.'); }

const OWN = { phonemizer: { phonemize }, sharp: noPictures };
let installed = false;
function useOwnVoiceParts() {
  if (installed) return;
  installed = true;
  const load = Module._load;
  Module._load = function (request, ...rest) {
    return Object.hasOwn(OWN, request) ? OWN[request] : load.call(this, request, ...rest);
  };
}

module.exports = { espeak, phonemize, useOwnVoiceParts };
