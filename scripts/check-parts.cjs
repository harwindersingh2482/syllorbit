// Fails a build that holds a part Syllorbit may not ship, or that lost its
// licence notices. Run it on the "resources" folder of a finished app:
//   node scripts/check-parts.cjs release/win-unpacked/resources [Windows installer]
// With an installer it also checks the helper files inside that installer.
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Each part left out, and why. docs/LICENSING_REVIEW.md has the details.
const FORBIDDEN = [
  [/x26[45]/i, 'x264 and x265 are GPL and would sit in one program with closed Intel and NVIDIA code'],
  [/cudnn/i, 'NVIDIA cuDNN is not needed and its terms do not suit this app'],
  [/directml/i, 'Microsoft DirectML is not needed and came without terms'],
  [/libvips|sharp-(win32|darwin)/i, 'sharp and libvips are not needed'],
  [/^libiomp5\.dylib$/i, 'Intel\'s OpenMP runtime was replaced by LLVM\'s'],
  [/mp3lame|libiconv|opencore-amr|svtav1|libvpx|libvpl/i, 'PyAV\'s own codec bundle must not come back'],
];
// Every other program library in the app, all described in THIRD_PARTY_NOTICES.md.
// A new one stops the build until somebody has looked at its licence.
const KNOWN = [
  /^elevate\.exe$/, /^HarvionyxKeyboardHook\.exe$/, /^HarvionyxWhisperWorker(\.exe)?$/,
  /^(lib)?ctranslate2(\.\d+)*\.(dll|dylib)$/, /^lib(omp|iomp5md)\.dll$/, /^libomp\.dylib$/,
  /^onnxruntime(_providers_shared)?\.dll$/, /^libonnxruntime(\.\d+)*\.dylib$/, /^onnxruntime_binding\.node$/,
  /^libscipy_openblas64_[-.\w]*\.(dll|dylib)$/, /^libncursesw\.5\.dylib$/,
  /^python3(11)?\.dll$/, /^libpython3\.11\.dylib$/, /^lib(crypto|ssl)[-.]3\.(dll|dylib)$/, /^libffi-8\.dll$/, /^sqlite3\.dll$/,
  /^(msvcp140(_1)?|vcruntime140(_1)?)(-\w+)?\.dll$/i,
];
// The two OpenMP files on Windows, exactly as scripts/openmp made and tested them:
// our own adapter, which has to carry this name, and LLVM's runtime behind it.
const OPENMP = {
  'libiomp5md.dll': '3badfc79349a0bcc3d43a233f442544cfed6ffc6fe63866db265f665e8ec4ebd',
  'libomp.dll': 'c849aad3c34b6e4be7fcf309378afb3accd7a5e21daf44c43ae875ce231e0317',
};
const FFMPEG = /^(lib)?(avcodec|avdevice|avfilter|avformat|avutil|swresample|swscale)[-.\d].*\.(dll|dylib)$/i;
const NOTICES = ['THIRD_PARTY_NOTICES.md', 'SOURCE_CODE.md', 'licenses/texts/GPL-3.0.txt', 'licenses/texts/LGPL-2.1.txt', 'licenses/texts/LGPL-3.0.txt', 'licenses/texts/Apache-2.0.txt', 'licenses/vendor/LLVM-OpenMP-LICENSE.txt', 'licenses/vendor/Intel-Simplified-Software-License.txt', 'licenses/vendor/NVIDIA-CUDA-LICENSE.txt', 'licenses/runtime/Python-3.11-LICENSE.txt'];
const CHROMIUM = 'LICENSES.chromium.html';
// What Electron puts next to the resources: libraries on Windows, frameworks on a Mac.
const SHELL = [/^(d3dcompiler_47|dxcompiler|dxil|ffmpeg|libEGL|libGLESv2|vk_swiftshader|vulkan-1)\.dll$/, /^Syllorbit\.exe$/, /^(Electron Framework|Mantle|ReactiveObjC|Squirrel)\.framework$/, /^Syllorbit Helper( \(\w+\))?\.app$/];
// The exact helper files electron-builder puts into the Windows installer. The
// sources of the first two are in scripts/source/sources.json.
const INSTALLER = {
  'StdUtils.dll': 'b72e9013a6204e9f01076dc38dabbf30870d44dfc66962adbf73619d4331601e',
  'nsis7z.dll': 'b393f05e8ff919ef071181050e1873c9a776e1a0ae8329aefff7007d0cadf592',
  'UAC.dll': '2f7f8fc05dc4fd0d5cda501b47e4433357e887bbfed7292c028d99c73b52dc08',
  'WinShell.dll': '9be85b986ea66a6997dde658abe82b3147ed2a1a3dcb784bb5176f41d22815a6',
  'System.dll': '3eb38ae99653a7dbc724132ee240f6e5c4af4bfe7c01d31d23faf373f9f2eaca',
  'nsDialogs.dll': '1e40211af65923c2f4fd02ce021458a7745d28e2f383835e3015e96575632172',
  'nsExec.dll': '5d9ceb1ce5f35aea5f9e5a0c0edeeec04dfefe0c77890c80c70e98209b58b962',
};

function walk(folder, base = folder) {
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap(item => {
    const full = path.join(folder, item.name);
    return item.isDirectory() ? walk(full, base) : item.isFile() ? [path.relative(base, full).replaceAll('\\', '/')] : [];
  });
}

function checkOpenMP(resources, files) {
  const read = name => fs.readFileSync(path.join(resources, name));
  const problems = [];
  const parts = files.filter(name => name.startsWith('whisper/') && /omp[^/]*\.(dll|dylib)$/i.test(path.posix.basename(name)));
  for (const name of parts) {
    const known = OPENMP[path.posix.basename(name)];
    if (read(name).includes('Intel(R) OMP')) problems.push(`${name}: this is Intel's OpenMP runtime, which was replaced by LLVM's`);
    else if (known ? crypto.createHash('sha256').update(read(name)).digest('hex') !== known : !read(name).includes('LLVM OMP')) problems.push(`${name}: not the OpenMP file that was tested`);
  }
  const has = name => parts.some(file => path.posix.basename(file) === name);
  for (const name of files.filter(file => /(^|\/)(lib)?ctranslate2[^/]*\.(dll|dylib)$/.test(file))) {
    // The Windows library always needs both files. On a Mac only the Intel one uses OpenMP.
    if (name.endsWith('.dll') ? !has('libiomp5md.dll') || !has('libomp.dll') : read(name).includes('omp5.dylib') || (read(name).includes('libomp.dylib') && !has('libomp.dylib'))) problems.push(`${name}: does not have LLVM's OpenMP runtime next to it`);
  }
  return problems;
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
  problems.push(...checkOpenMP(resources, files));
  const tools = new Set(files.map(name => name.match(/^whisper\/_internal\/(Cython|setuptools|pip|wheel|delocate|delvewheel|ziglang|zstandard)(?=[-/.])/i)?.[1]).filter(Boolean));
  for (const tool of tools) problems.push(`whisper: ${tool} is a build tool and does not belong in the app`);
  for (const name of archived || []) if (/^\/?node_modules\/(phonemizer|sharp|@img)\//.test(name.replaceAll('\\', '/'))) problems.push(`app.asar holds ${name}`);
  for (const name of NOTICES) if (!files.includes(name)) problems.push(`missing notice: ${name}`);
  // On Windows this file is next to the program, on a Mac inside the resources.
  if (![resources, path.dirname(resources)].some(folder => fs.existsSync(path.join(folder, CHROMIUM)))) problems.push(`missing notice: ${CHROMIUM}`);
  if (!files.some(name => name.endsWith('espeak-ng-emscripten/COPYING'))) problems.push('missing eSpeak NG licence');
  return [...new Set(problems)];
}

// `folder` is the one that holds the resources folder of a finished app.
function checkShell(folder) {
  const frameworks = path.join(folder, 'Frameworks');
  const names = fs.existsSync(frameworks) ? fs.readdirSync(frameworks) : fs.readdirSync(folder).filter(name => /\.(dll|exe)$/i.test(name));
  if (!names.length) return ['no program files were found next to the resources, so they could not be checked'];
  return names.filter(name => !SHELL.some(pattern => pattern.test(name))).map(name => `${name}: nobody has checked its licence yet`);
}

// `folder` holds the unpacked helper files of an installer.
function checkInstaller(folder) {
  const files = walk(folder).filter(name => /\.(dll|exe)$/i.test(name));
  if (!files.length) return ['installer: no helper files were found in it, so nothing could be checked'];
  return files.flatMap(file => {
    const known = INSTALLER[path.posix.basename(file)];
    const found = crypto.createHash('sha256').update(fs.readFileSync(path.join(folder, file))).digest('hex');
    return known === found ? [] : [`installer, ${file}: ${known ? 'another version than the one whose source is published' : 'nobody has checked its licence yet'}`];
  });
}

function checkSetup(setup) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'syllorbit-setup-'));
  try {
    const unpack = path.join(path.dirname(require.resolve('electron-winstaller/package.json', { paths: [path.join(__dirname, '..')] })), 'vendor', '7z-x64.exe');
    execFileSync(unpack, ['x', '-y', `-o${folder}`, setup, '-ir!$PLUGINSDIR\\*.dll', '-ir!$PLUGINSDIR\\*.exe'], { stdio: 'ignore' });
    return checkInstaller(folder);
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
}

module.exports = { checkParts, OPENMP, checkShell, checkInstaller, checkSetup, NOTICES };

if (require.main === module) {
  const resources = path.resolve(process.argv[2] || 'release/win-unpacked/resources');
  const asar = require(require.resolve('@electron/asar', { paths: [process.cwd(), path.join(__dirname, '..')] }));
  const problems = checkParts(resources, { archived: asar.listPackage(path.join(resources, 'app.asar')) });
  problems.push(...checkShell(path.dirname(resources)));
  if (process.argv[3]) problems.push(...checkSetup(path.resolve(process.argv[3])));
  for (const problem of problems) console.error(`FAIL ${problem}`);
  if (problems.length) process.exit(1);
  console.log('PASS every shipped part is accounted for');
}
