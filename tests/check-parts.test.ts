import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { checkParts, NOTICES } = require('../scripts/check-parts.cjs');
const LIBRARIES = ['avcodec-62', 'avdevice-62', 'avfilter-11', 'avformat-62', 'avutil-60', 'swresample-6', 'swscale-9'];

describe('parts that may ship', () => {
  let folder: string;
  const put = (name: string, text = 'x') => { const file = path.join(folder, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'parts-test-'));
    for (const name of NOTICES) put(name);
    put('LICENSES.chromium.html');
    put('app.asar.unpacked/node_modules/@echogarden/espeak-ng-emscripten/COPYING');
    for (const name of LIBRARIES) put(`whisper/_internal/av.libs/${name}-abc.dll`, 'LGPL version 2.1 or later --disable-encoders');
  });
  afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

  it('accepts a clean build', () => expect(checkParts(folder, { archived: ['\\node_modules\\kokoro-js\\package.json'] })).toEqual([]));

  it('refuses parts that were left out on purpose', () => {
    put('whisper/_internal/av.libs/libx264-165-abc.dll');
    put('whisper/_internal/ctranslate2/cudnn64_9.dll');
    const problems = checkParts(folder, { archived: ['\\node_modules\\phonemizer\\dist\\phonemizer.cjs', '\\node_modules\\sharp\\package.json'] });
    expect(problems.join('\n')).toMatch(/x264[\s\S]*cudnn[\s\S]*phonemizer[\s\S]*sharp/);
    expect(problems).toHaveLength(4);
  });

  it('refuses a library nobody has looked at', () => {
    put('whisper/_internal/av.libs/libsomething-1.dll');
    expect(checkParts(folder)).toEqual([expect.stringContaining('libsomething-1.dll')]);
  });

  it('refuses an FFmpeg with GPL parts', () => {
    put('whisper/_internal/av.libs/avcodec-62-abc.dll', 'LGPL version 2.1 or later --enable-gpl');
    expect(checkParts(folder)).toEqual([expect.stringContaining('--enable-gpl')]);
  });

  it('refuses a build without its notices', () => {
    fs.rmSync(path.join(folder, 'SOURCE_CODE.md'));
    fs.rmSync(path.join(folder, 'LICENSES.chromium.html'));
    expect(checkParts(folder)).toEqual(['missing notice: SOURCE_CODE.md', 'missing notice: LICENSES.chromium.html']);
  });
});
