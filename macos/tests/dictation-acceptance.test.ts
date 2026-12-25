import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

// Sentences where one wrong word changes what somebody does or pays.
const require = createRequire(import.meta.url);
const { createDictationPipeline } = require('../electron/dictation-pipeline.cjs');

type Extra = { settings?: Record<string, unknown>; rewrite?: (text: string) => string; app?: { process: string; title: string } };
async function dictate(heard: string, { settings = {}, rewrite, app }: Extra = {}) {
  const ai = vi.fn(async (_id: string, text: string) => ({ text: rewrite!(text) }));
  const pipeline = createDictationPipeline({
    settings: { get: async () => ({ vocabulary: ['n8n', 'Harvionyx'], formatting: rewrite ? 'clean' : 'raw', aiProviderId: rewrite ? 'p' : '', saveHistory: false, language: 'en', ...settings }) },
    localTranscribe: async () => ({ text: heard, language: 'en', segments: [{ start: 0, end: 3, text: heard }] }),
    cloud: { transcribe: vi.fn() }, rewrite: ai, history: { append: vi.fn() }, ...(app ? { getAppContext: async () => app } : {}),
  });
  return (await pipeline.process({ id: 'a', recordingPath: 'C:/a.webm', model: 'base', language: 'en', purpose: 'dictation' })).text as string;
}

describe('sentences that must keep their meaning', () => {
  it('keeps n8n when it was said and "an eight" when that was said', async () => {
    expect(await dictate('We automate it with n8n.')).toBe('We automate it with n8n.');
    expect(await dictate('I would give the film an eight.')).toBe('I would give the film an eight.');
  });

  it('keeps a file path as it is', async () => {
    const editor = { process: 'Code', title: 'App.tsx - Visual Studio Code' };
    expect(await dictate('Open src/ui/App.tsx', { app: editor, settings: { codeMode: true } })).toMatch(/src\/ui\/App\.tsx/);
    expect(await dictate('Open src/ui/App.tsx and rename it.')).toContain('src/ui/App.tsx');
  });

  it('keeps the prohibition and the corrected amount, with and without an AI', async () => {
    const heard = 'Do not send ₹15,000. Make that ₹1,500.';
    const plain = await dictate(heard);
    expect(plain).toMatch(/do not send/i); expect(plain).toContain('₹1,500');
    const tidy = await dictate(heard, { rewrite: () => 'Do not send ₹1,500.' });
    expect(tidy).toMatch(/do not send/i); expect(tidy).toContain('₹1,500');
    // An AI that drops the "not" or invents an amount is not believed.
    for (const wrong of ['Send ₹1,500.', 'Do not send ₹2,500.']) {
      const kept = await dictate(heard, { rewrite: () => wrong });
      expect(kept, wrong).toMatch(/do not send/i); expect(kept, wrong).toContain('₹1,500');
    }
  });

  it('follows a spoken correction and leaves "do not send it" alone', async () => {
    const kept = await dictate('Send the Harvionyx update on Thursday, actually Friday.', { rewrite: () => 'Send the Harvionyx update on Friday.' });
    expect(kept).toBe('Send the Harvionyx update on Friday.');
    expect(await dictate('Please do not send it.', { rewrite: () => 'Please send it.' })).toBe('Please do not send it.');
  });
});

describe('a speech model that only knows English', () => {
  const { modelForLanguage } = require('../electron/local-models.cjs');
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const withModels = (folders: string[], check: (dir: string) => void) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'syllorbit-models-'));
    try {
      for (const folder of folders) { const place = path.join(dir, folder, 'snapshots', 'a'); fs.mkdirSync(place, { recursive: true }); for (const file of ['config.json', 'model.bin']) fs.writeFileSync(path.join(place, file), 'x'); }
      check(dir);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  };

  it('is replaced for another language, or the reason is given', () => {
    withModels(['models--Systran--faster-whisper-base'], dir => {
      expect(modelForLanguage({ model: 'distil-large-v3', language: 'hi' }, dir)).toBe('base');
      expect(modelForLanguage({ model: 'small.en', language: 'auto', preferredLanguages: ['en', 'pa'] }, dir)).toBe('base');
      expect(modelForLanguage({ model: 'small.en', language: 'en' }, dir)).toBe('small.en');
      expect(modelForLanguage({ model: 'small.en', language: 'auto' }, dir)).toBe('small.en');
      expect(modelForLanguage({ model: 'small', language: 'ur' }, dir)).toBe('small');
    });
    withModels([], dir => expect(() => modelForLanguage({ model: 'medium.en', language: 'hi' }, dir)).toThrow(/only understands English/));
  });

  it('can be removed without touching the other models, and uses the same folders as the Python side', async () => {
    const { LOCAL_MODEL_IDS, folderOf, removeModel } = require('../electron/local-models.cjs');
    const catalog = fs.readFileSync(path.join(__dirname, '../python/model_catalog.py'), 'utf8') as string;
    for (const id of LOCAL_MODEL_IDS) expect(catalog).toMatch(new RegExp(`"${id.replace('.', '\\.')}": \\{[^}]*"repo": "${folderOf(id).replace('models--', '').replace('--', '/').replace('.', '\\.')}"`));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'syllorbit-models-'));
    try {
      for (const id of ['base', 'small']) fs.mkdirSync(path.join(dir, folderOf(id), 'snapshots'), { recursive: true });
      await removeModel('base', dir);
      expect(fs.readdirSync(dir)).toEqual([folderOf('small')]);
      await expect(removeModel('../small', dir)).rejects.toThrow('Invalid model');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
