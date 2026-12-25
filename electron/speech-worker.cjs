// Voice worker: runs the Kokoro text-to-speech model off the main process.
// Started by speech-engine.cjs as an Electron utility process (or a plain
// Node child process in tests). The model is downloaded once into the app's
// data folder and then works offline.

const { espeak, useOwnVoiceParts } = require('./voice-parts.cjs');

const MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';
const port = process.parentPort || null;
const post = message => { if (port) port.postMessage(message); else if (process.send) process.send(message); };
const listen = handler => { if (port) port.on('message', event => handler(event.data)); else process.on('message', handler); };

let tts = null;
let loading = null;

function load(cacheDir) {
  if (tts) return Promise.resolve(tts);
  if (!loading) {
    loading = (async () => {
      useOwnVoiceParts();
      const { env } = require('@huggingface/transformers');
      const { KokoroTTS } = require('kokoro-js');
      env.cacheDir = cacheDir;
      env.allowLocalModels = false;
      let last = -1;
      tts = await KokoroTTS.from_pretrained(MODEL_ID, {
        dtype: 'fp32',
        device: 'cpu',
        progress_callback: item => {
          if (!item || item.status !== 'progress' || !/\.onnx$/.test(String(item.file || ''))) return;
          const percent = Math.max(0, Math.min(100, Math.round(Number(item.progress) || 0)));
          if (percent !== last) { last = percent; post({ type: 'progress', percent }); }
        },
      });
      return tts;
    })().catch(error => { loading = null; throw error; });
  }
  return loading;
}

// Hindi and Punjabi: the library only knows English sounds, so the full
// eSpeak NG phonemizer turns the text into sounds and the model speaks them
// with one of its Hindi voices.
const INDIC_VOICES = new Set(['hf_alpha', 'hf_beta', 'hm_omega', 'hm_psi']);
async function sounds(text, language) {
  const engine = await espeak();
  engine.set_voice(language === 'pa' ? 'pa' : 'hi');
  const parts = [];
  // Keep pauses: each clause is converted on its own and the punctuation put back.
  for (const piece of String(text).split(/([,;:，、]+|[.!?।॥…]+)/)) {
    if (!piece.trim()) continue;
    if (/^[,;:，、]+$/.test(piece)) { parts.push(','); continue; }
    if (/^[.!?।॥…]+$/.test(piece)) { parts.push(/\?/.test(piece) ? '?' : /!/.test(piece) ? '!' : '.'); continue; }
    const result = engine.synthesize_ipa(piece);
    const ipa = String((result && result.ipa) || '').replace(/\([a-z-]+\)/g, '').replace(/[_+]/g, '').replace(/\s+/g, ' ').trim();
    if (ipa) parts.push(' ' + ipa);
  }
  return parts.join('').trim();
}

const friendly = error => {
  const text = String((error && error.message) || error || '');
  if (/fetch|network|ENOTFOUND|ECONN|EAI_AGAIN|timed? ?out|Unauthorized|404|Could not locate/i.test(text)) return 'The voice could not be downloaded. Check your internet connection and try again.';
  return 'The voice engine could not start.';
};

listen(async message => {
  if (!message || typeof message !== 'object') return;
  const { id, type } = message;
  try {
    if (type === 'load') {
      await load(String(message.cacheDir));
      post({ type: 'done', id });
    } else if (type === 'speak') {
      const engine = await load(String(message.cacheDir));
      const voice = Object.hasOwn(engine.voices, message.voice) ? message.voice : 'af_heart';
      const speed = Math.max(0.7, Math.min(1.5, Number(message.speed) || 1));
      let audio;
      if (message.language === 'hi' || message.language === 'pa') {
        const phonemes = await sounds(String(message.text).slice(0, 600), message.language);
        if (!phonemes) throw new Error('nothing to say');
        const { input_ids } = engine.tokenizer(phonemes, { truncation: true });
        audio = await engine.generate_from_ids(input_ids, { voice: INDIC_VOICES.has(message.voice) ? message.voice : 'hf_alpha', speed });
      } else audio = await engine.generate(String(message.text).slice(0, 600), { voice, speed });
      post({ type: 'done', id, samples: audio.audio, sampleRate: audio.sampling_rate });
    }
  } catch (error) {
    post({ type: 'failed', id, message: type === 'speak' && tts ? 'That text could not be spoken.' : friendly(error) });
  }
});

post({ type: 'started' });
