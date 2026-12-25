// Fails a build that holds a part Syllorbit may not ship, or that lost its
// licence notices. Run it on the "resources" folder of a finished app:
//   node scripts/check-parts.cjs release/win-unpacked/resources
const fs = require('node:fs');
const path = require('node:path');

// Each part left out, and why. docs/LICENSING_REVIEW.md has the details.
const FORBIDDEN = [
  [/x26[45]/i, 'x264 and x265 are GPL and would sit in one program with closed Intel and NVIDIA code'],
  [/cudnn/i, 'NVIDIA cuDNN is not needed and its terms do not suit this app'],
  [/directml/i, 'Microsoft DirectML is not needed and came without terms'],
  [/libvips|sharp-(win32|darwin)/i, 'sharp and libvips are not needed'],
  [/mp3lame|libiconv|opencore-amr|svtav1|libvpx|libvpl/i, 'PyAV\'s own codec bundle must not come back'],
];
// Every other program library in the app, all described in THIRD_PARTY_NOTICES.md.
// A new one stops the build until somebody has looked at its licence.
const KNOWN = [
  /^elevate\.exe$/, /^HarvionyxKeyboardHook\.exe$/, /^HarvionyxWhisperWorker(\.exe)?$/,
  /^(lib)?ctranslate2(\.\d+)*\.(dll|dylib)$/, /^libiomp5(md)?\.(dll|dylib)$/,
  /^onnxruntime(_providers_shared)?\.dll$/, /^libonnxruntime(\.\d+)*\.dylib$/, /^onnxruntime_binding\.node$/,
  /^libscipy_openblas64_[-.\w]*\.(dll|dylib)$/, /^libncursesw\.5\.dylib$/,
  /^python3(11)?\.dll$/, /^libpython3\.11\.dylib$/, /^lib(crypto|ssl)[-.]3\.(dll|dylib)$/, /^libffi-8\.dll$/, /^sqlite3\.dll$/,
  /^(msvcp140(_1)?|vcruntime140(_1)?)(-\w+)?\.dll$/i,
];
const FFMPEG = /^(lib)?(avcodec|avdevice|avfilter|avformat|avutil|swresample|swscale)[-.\d].*\.(dll|dylib)$/i;
const NOTICES = ['THIRD_PARTY_NOTICES.md', 'SOURCE_CODE.md', 'licenses/texts/GPL-3.0.txt', 'licenses/texts/LGPL-2.1.txt', 'licenses/texts/LGPL-3.0.txt', 'licenses/texts/Apache-2.0.txt', 'licenses/vendor/Intel-OpenMP-LICENSE.txt', 'licenses/vendor/Intel-Simplified-Software-License.txt', 'licenses/vendor/NVIDIA-CUDA-LICENSE.txt', 'licenses/runtime/Python-3.11-LICENSE.txt'];
const CHROMIUM = 'LICENSES.chromium.html';

function walk(folder, base = folder) {
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap(item => {
    const full = path.join(folder, item.name);
    return item.isDirectory() ? walk(full, base) : item.isFile() ? [path.relative(base, full).replaceAll('\\', '/')] : [];
  });
}

function checkParts(resources, { archived } = {}) {
  const problems = [];
  const files = walk(resources);
  for (const file of files.filter(name => !name.startsWith('licenses/'))) {
    for (const [pattern, why] of FORBIDDEN) if (pattern.test(path.posix.basename(file))) problems.push(`${file}: ${why}`);
  }
  for (const file of files) {
    const name = path.posix.basename(file);
    if (/\.(dll|dylib|node|exe)$/i.test(name) && !FFMPEG.test(name) && !FORBIDDEN.some(([pattern]) => pattern.test(name)) && !KNOWN.some(pattern => pattern.test(name))) problems.push(`${file}: nobody has checked this library's licence yet`);
  }
  const ffmpeg = files.filter(name => name.startsWith('whisper/') && FFMPEG.test(path.posix.basename(name)));
  if (new Set(ffmpeg.map(name => path.posix.basename(name).match(FFMPEG)[2].toLowerCase())).size !== 7) problems.push(`expected the seven FFmpeg libraries, found ${ffmpeg.length}`);
  for (const name of ffmpeg) {
    const data = fs.readFileSync(path.join(resources, name));
    if (!data.includes('LGPL version 2.1 or later')) problems.push(`${name}: does not say it is LGPL 2.1 or later`);
    for (const option of ['--enable-gpl', '--enable-nonfree', '--enable-version3', '--enable-lib']) if (data.includes(option)) problems.push(`${name}: built with ${option}`);
  }
  for (const name of archived || []) if (/^\/?node_modules\/(phonemizer|sharp|@img)\//.test(name.replaceAll('\\', '/'))) problems.push(`app.asar holds ${name}`);
  for (const name of NOTICES) if (!files.includes(name)) problems.push(`missing notice: ${name}`);
  // On Windows this file is next to the program, on a Mac inside the resources.
  if (![resources, path.dirname(resources)].some(folder => fs.existsSync(path.join(folder, CHROMIUM)))) problems.push(`missing notice: ${CHROMIUM}`);
  if (!files.some(name => name.endsWith('espeak-ng-emscripten/COPYING'))) problems.push('missing eSpeak NG licence');
  return [...new Set(problems)];
}

module.exports = { checkParts, NOTICES };

if (require.main === module) {
  const resources = path.resolve(process.argv[2] || 'release/win-unpacked/resources');
  const asar = require(require.resolve('@electron/asar', { paths: [process.cwd(), path.join(__dirname, '..')] }));
  const problems = checkParts(resources, { archived: asar.listPackage(path.join(resources, 'app.asar')) });
  for (const problem of problems) console.error(`FAIL ${problem}`);
  if (problems.length) process.exit(1);
  console.log('PASS every shipped part is accounted for');
}
