'use strict';
// The ten questions of the 1.3.0 review probe, asked of the current code.
// The original called rankNotes() and excerpt(), which no longer exist: search
// now goes through one local index, and long meetings are read in parts. The
// questions and the made-up inputs are the same; only those calls changed.
//   node tests/regression-probe.cjs
const path = require('node:path');
const load = name => require(path.join(__dirname, '../electron', `${name}.cjs`));
globalThis.fetch = async () => { throw new Error('Live requests are disabled in this probe'); };
const { createMeetingNotesStore } = load('meeting-notes-store');
const { createMeetingNotesAI } = load('meeting-notes-ai');
const { createPassageIndex } = load('passage-index');
const { createDictationPipeline } = load('dictation-pipeline');
const { createCloudTranscriber } = load('cloud-transcription');
let gaps = 0;
const check = (question, pass, seen) => { if (!pass) gaps += 1; console.log(`${pass ? 'PASS' : 'GAP '}  ${question} | ${JSON.stringify(seen)}`); };
const vault = { list: async () => [{ id: 'mock', provider: 'groq', baseUrl: 'https://example.invalid/v1', name: 'mock', model: 'mock' }], getSecret: async () => 'dummy' };

(async () => {
  const disk = new Map([['notes.json', '[]']]);
  const io = {
    readFile: async file => { if (!disk.has(file)) throw Object.assign(new Error('missing'), { code: 'ENOENT' }); return disk.get(file); },
    writeFile: async (file, value) => { disk.set(file, value); }, rename: async (from, to) => { disk.set(to, disk.get(from)); disk.delete(from); }, mkdir: async () => {},
  };
  const store = createMeetingNotesStore('notes.json', io);
  for (let i = 1; i <= 501; i += 1) await store.create(`Note ${i}`);
  const rows = JSON.parse(disk.get('notes.json')).notes;
  check('501 created notes survive in storage', rows.length === 501 && rows.some(note => note.title === 'Note 1'), { count: rows.length });

  const transcript = `${'a '.repeat(22500)}quartz decision${' b'.repeat(22500)}`;
  const notes = Array.from({ length: 6 }, (_, i) => ({ id: `n${i + 1}`, title: 'call', thoughts: '', summary: '', createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', transcript: i === 5 ? `${transcript} AI Q2` : 'unrelated' }));
  const index = createPassageIndex(); await index.sync(notes);
  for (const word of ['quartz', 'AI', 'Q2', 'zebracorn']) {
    const found = index.search(word).hits.map(hit => hit.noteId);
    check(`Evidence search for ${word}`, word === 'zebracorn' ? found.length === 0 : found[0] === 'n6', found);
  }
  const sent = [];
  const ai = createMeetingNotesAI({ providers: vault, index, fetcher: async (_url, init) => { sent.push(String(init.body)); return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'ok' } }] }), text: async () => '{"choices":[{"message":{"content":"ok"}}]}' }; } });
  await ai.summarize('mock', notes[5], 'concise');
  check('A long summary reads the decision in the middle', sent.some(body => body.includes('quartz')), { requests: sent.length });
  sent.length = 0;
  await ai.askAll('mock', notes, 'What was the quartz decision?').catch(error => sent.push(error.message));
  check('A question reads the decision in the middle', sent.some(body => body.includes('quartz')), { requests: sent.length });

  const forms = [], word = 'ZephyrBoroughTest';
  const cloud = createCloudTranscriber({ providers: vault, stat: async () => ({ size: 1024 }), readFile: async () => Buffer.from('simulated audio'), fetcher: async (_url, init) => { forms.push(init.body.get('prompt') || ''); return { ok: true, status: 200, json: async () => ({ text: 'Hello.' }) }; } });
  const settings = { vocabulary: ['Harvionyx'], pronunciations: [{ from: 'Harvey onyx', to: 'Harvionyx' }], saveHistory: false };
  const pipeline = createDictationPipeline({ settings: { get: async () => settings }, localTranscribe: async () => ({ text: 'Harvey onyx', segments: [{ start: 0, end: 1, text: 'Harvey onyx' }] }), takeScreenContext: () => ({ text: `Friday with ${word}` }), cloud });
  const request = { recordingPath: 'virtual.webm', model: 'small' };
  const result = await pipeline.process({ ...request, purpose: 'meeting' });
  check('Meeting corrections reach timed text', result.text === 'Harvionyx' && result.segments[0]?.text?.trim() === result.text, { full: result.text, timed: result.segments[0]?.text });
  Object.assign(settings, { contextToAI: false, transcriptionEngine: 'cloud', transcriptionProviderId: 'mock' });
  for (const enabled of [true, false]) {
    settings.contextAwareness = enabled; forms.length = 0;
    await pipeline.process({ ...request, purpose: 'dictation' });
    check(`No screen terms in cloud prompt with local awareness ${enabled ? 'on' : 'off'}`, forms.length > 0 && !forms.some(prompt => prompt.includes(word)), { mockForms: forms.length });
  }
  console.log(gaps ? `${gaps} gaps.` : 'No gaps. No live provider was used.');
  process.exitCode = gaps ? 1 : 0;
})().catch(error => { console.error('Probe failed to run', error); process.exitCode = 2; });
