// Runs the text cases (names, repairs, spoken corrections) through the
// dictation pipeline without any AI, network or saved profile, so that two
// versions of the code can be compared on the same input. Text only: it says
// nothing about how well speech is recognised.
//   node scripts/bench/offline-compare.cjs [folder that holds electron/]
const path = require('node:path');
const root = path.resolve(process.argv[2] || path.join(__dirname, '../..'));
const { createDictationPipeline } = require(path.join(root, 'electron/dictation-pipeline.cjs'));
globalThis.fetch = async () => { throw new Error('This benchmark never uses the network'); };
const base = { pauseLayout: 'paragraphs', pauseMode: 'smart', pauseSeconds: 1.1, removeFillers: true, voiceCommands: true, backtrack: true, autoCorrectTerms: true, knownTerms: true, autoLists: true, termRepair: false, vocabulary: [], replacements: [], pronunciations: [], snippets: [], saveHistory: false, language: 'en', transcriptionEngine: 'local', contextAwareness: false, qualityReview: false };
const tidy = text => text.replace(/[ \t]+/g, ' ').trim();

async function run(input, settings) {
  const pipeline = createDictationPipeline({ settings: { get: async () => ({ ...base, ...settings }) }, localTranscribe: async () => ({ text: input, language: 'en', languageProbability: 1, segments: [] }), cloud: null, history: null });
  const start = process.hrtime.bigint();
  const { text } = await pipeline.process({ id: 'bench', recordingPath: 'bench.webm', model: 'bench', language: 'en', vocabulary: settings.vocabulary || [], durationSeconds: 5, purpose: 'dictation' });
  return { text, ms: Number(process.hrtime.bigint() - start) / 1e6 };
}

(async () => {
  const table = {}, times = [], outputs = {};
  const count = (key, pass) => { const row = table[key] ||= { pass: 0, of: 0 }; row.of += 1; if (pass) row.pass += 1; };
  for (const item of require('./name-cases.json').cases) {
    const { text, ms } = await run(item.in, { formatting: 'raw', vocabulary: item.vocabulary }); times.push(ms); outputs[item.id] = text;
    const low = text.toLowerCase();
    count(`names / ${item.group}`, (item.has || []).every(word => low.includes(word.toLowerCase())) && (item.not || []).every(word => !low.includes(word.toLowerCase())));
  }
  for (const [index, item] of require('./repair-cases.json').cases.entries()) {
    const { text, ms } = await run(item.in, { formatting: 'clean' }); times.push(ms); outputs[`repair-${index}`] = text;
    count(`repairs / ${item.set} ${item.same ? 'left alone' : 'corrected'}`, (item.same ? [item.in] : item.expect).some(wanted => tidy(wanted) === tidy(text)));
  }
  times.sort((a, b) => a - b);
  console.log(JSON.stringify({ table: Object.fromEntries(Object.entries(table).map(([key, row]) => [key, `${row.pass}/${row.of}`])), cases: times.length, medianMs: +times[times.length >> 1].toFixed(2), p95Ms: +times[Math.floor(times.length * 0.95)].toFixed(2), ...(process.env.OUTPUTS ? { outputs } : {}) }, null, 1));
})();
