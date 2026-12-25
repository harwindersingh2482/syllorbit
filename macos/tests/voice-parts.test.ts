import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const Module = require('node:module');
const parts = require('../electron/voice-parts.cjs');

describe('the voice uses only parts Syllorbit can account for', () => {
  it('turns English text into the sounds the voice library expects', async () => {
    expect(await parts.phonemize('Hello world.', 'en-us')).toEqual(['həlˈoʊ wˈɜːld']);
    expect(await parts.phonemize('Hello world.', 'en')).toEqual(['həlˈəʊ wˈɜːld']);
    expect((await parts.phonemize('Please import four more recordings', 'en-us')).join(' ')).not.toContain('_');
    expect(await parts.phonemize('', 'en-us')).toEqual([]);
  });

  it('keeps English right after Hindi used the same engine', async () => {
    const engine = await parts.espeak();
    engine.set_voice('hi');
    expect(engine.synthesize_ipa('नमस्ते').ipa).toBeTruthy();
    expect(await parts.phonemize('Hello world.', 'en-us')).toEqual(['həlˈoʊ wˈɜːld']);
  });

  it('gives the voice library these parts instead of the packages left out', () => {
    const load = Module._load;
    try {
      parts.useOwnVoiceParts();
      parts.useOwnVoiceParts();
      expect(require('phonemizer').phonemize).toBe(parts.phonemize);
      expect(() => require('sharp')()).toThrow('Picture handling');
      expect(require('node:path')).toBeTruthy();
    } finally { Module._load = load; }
  });

  it('leaves those packages out of the installer', () => {
    const file = ['../electron-builder.yml', '../electron-builder.mac.yml'].map(name => new URL(name, import.meta.url)).find(url => { try { readFileSync(url); return true; } catch { return false; } });
    const rules = readFileSync(file!, 'utf8');
    for (const name of ['phonemizer', 'sharp', '@img']) {
      expect(rules).toContain(`'!node_modules/${name}/**'`);
      expect(rules).not.toMatch(new RegExp(`^\\s+- node_modules/${name}/`, 'm'));
    }
  });
});
