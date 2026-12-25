import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { checkParts, checkShell, checkInstaller, NOTICES } = require('../scripts/check-parts.cjs');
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

  it('wants LLVM\'s OpenMP runtime and refuses Intel\'s', () => {
    const own = 'whisper/_internal/ctranslate2';
    put(`${own}/ctranslate2.dll`);
    expect(checkParts(folder)).toEqual([expect.stringContaining('does not have LLVM')]);
    put(`${own}/libiomp5md.dll`, 'Intel(R) OMP version: 5.0');
    put(`${own}/libomp.dll`, 'LLVM OMP version, but another build');
    expect(checkParts(folder)).toEqual([expect.stringMatching(/libiomp5md\.dll: this is Intel/), expect.stringMatching(/libomp\.dll: not the OpenMP file that was tested/)]);
    fs.rmSync(path.join(folder, own), { recursive: true });
    put(`${own}/.dylibs/libctranslate2.4.9.5.dylib`, '@rpath/libomp.dylib');
    expect(checkParts(folder)).toEqual([expect.stringContaining('does not have LLVM')]);
    put(`${own}/.dylibs/libomp.dylib`, 'LLVM OMP version: 5.0');
    expect(checkParts(folder)).toEqual([]);
    put(`${own}/.dylibs/libiomp5.dylib`, 'Intel(R) OMP version: 5.0');
    expect(checkParts(folder)).toHaveLength(2);
    fs.rmSync(path.join(folder, own), { recursive: true });
    put(`${own}/.dylibs/libctranslate2.4.9.5.dylib`, 'no OpenMP in the Apple Silicon one');
    expect(checkParts(folder)).toEqual([]);
  });

  it('refuses parts that were left out on purpose', () => {
    put('whisper/_internal/av.libs/libx264-165-abc.dll');
    put('whisper/_internal/ctranslate2/cudnn64_9.dll');
    const problems = checkParts(folder, { archived: ['\\node_modules\\phonemizer\\dist\\phonemizer.cjs', '\\node_modules\\sharp\\package.json'] });
    expect(problems.join('\n')).toMatch(/x264[\s\S]*cudnn[\s\S]*phonemizer[\s\S]*sharp/);
    expect(problems).toHaveLength(4);
  });

  it('refuses anything new next to the resources', () => {
    fs.mkdirSync(path.join(folder, 'win'));
    expect(checkShell(path.join(folder, 'win'))).toEqual([expect.stringContaining('could not be checked')]);
    for (const name of ['Syllorbit.exe', 'ffmpeg.dll', 'new.dll', 'version.txt']) put(`win/${name}`);
    expect(checkShell(path.join(folder, 'win'))).toEqual([expect.stringContaining('new.dll')]);
    for (const name of ['Electron Framework.framework', 'Mantle.framework', 'ReactiveObjC.framework', 'Squirrel.framework', 'Syllorbit Helper.app', 'Syllorbit Helper (GPU).app', 'Other.framework']) fs.mkdirSync(path.join(folder, 'mac/Frameworks', name), { recursive: true });
    expect(checkShell(path.join(folder, 'mac'))).toEqual([expect.stringContaining('Other.framework')]);
  });

  it('refuses installer helpers that are new, changed or missing', () => {
    const inside = path.join(folder, 'setup');
    fs.mkdirSync(inside);
    expect(checkInstaller(inside)).toEqual([expect.stringContaining('nothing could be checked')]);
    put('setup/$PLUGINSDIR/StdUtils.dll', 'changed');
    put('setup/$PLUGINSDIR/other.dll');
    expect(checkInstaller(inside).sort()).toEqual([expect.stringContaining('StdUtils.dll: another version'), expect.stringContaining('other.dll: nobody has checked')]);
  });

  it('refuses build tools that slipped into the speech worker', () => {
    put('whisper/_internal/Cython/Compiler/Code.cpython-311-darwin.so');
    put('whisper/_internal/setuptools/_vendor/jaraco/text/Lorem ipsum.txt');
    put('whisper/_internal/numpy/core.py');
    expect(checkParts(folder)).toEqual([expect.stringContaining('Cython is a build tool'), expect.stringContaining('setuptools is a build tool')]);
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
