# Third-party notices for Syllorbit

Syllorbit is made by Harvionyx (earlier name: "Harvionyx Flow"). Harvionyx's own source code is under the MIT licence; see `LICENSE` in the source.

The Windows and Mac apps also contain the parts listed here. Each keeps its own licence. The MIT licence of Syllorbit's own code does not replace or narrow it.

- **Source code** of the GPL, LGPL and MPL parts is one file on the download page of every release. `SOURCE_CODE.md`, next to this file, says what is in it, how each part was built and how to use your own version.
- **Licence texts** are in the `licenses` folder next to this file.
- **Terms for the Intel and NVIDIA files** are in sections 7 and 8.

| Folder | Contents |
|---|---|
| `licenses/texts/` | GPL-3.0, GPL-2.0, LGPL-3.0, LGPL-2.1, Apache-2.0, GCC Runtime Library Exception 3.1 |
| `licenses/npm/` | Licence files of the Node packages |
| `licenses/python/` | Licence files of the Python packages and what is built into them |
| `licenses/runtime/` | Python, OpenSSL, ncurses, FFmpeg, MinGW-w64, Electron and its Mac frameworks, elevate, the Windows installer with its plug-ins, and Zig |
| `licenses/vendor/` | Intel, NVIDIA and LLVM OpenMP licences |

## 1. How this list was made

It describes version 1.4.0, checked on 26 December 2026 for Windows x64, Mac with Apple Silicon and Mac with an Intel processor.

- **Node packages:** the entries of `package-lock.json` that ship, compared with the files in the built `app.asar`.
- **Speech worker:** the built `whisper` folder, the installed package data and, for the Mac, the packages on PyPI with the versions in `macos/python/requirements-mac.lock.txt`.
- **Program libraries:** their imports, version data and embedded text.
- `scripts/check-parts.cjs` stops a build that contains a part which was left out on purpose, an FFmpeg with GPL parts, Intel's OpenMP runtime, or no notices.

Where a part ships:

- **asar** = inside `resources/app.asar`
- **unpacked** = `resources/app.asar.unpacked/node_modules/...`
- **whisper** = `resources/whisper/`, the separate program that recognises speech
- **app root** = next to the main program
- **Setup** = in the Windows installer; the uninstaller holds the same files except nsis7z
- **runtime download** = not in the app; fetched by the user's computer when a feature is first used

## 2. Component table

### 2.1 Application shell

| Component | Version | Licence (SPDX) | Ships in | Upstream |
|---|---|---|---|---|
| Electron | 40.10.6 | MIT | app root (main executable and DLLs) | https://github.com/electron/electron |
| Chromium and its libraries, including ANGLE, SwiftShader, Vulkan loader, ICU, V8 | 144.0.7559.236 | BSD-3-Clause and many others; full list in `LICENSES.chromium.html` | app root | https://www.chromium.org |
| FFmpeg in Electron (`ffmpeg.dll`, `libffmpeg.dylib`) | Chromium's copy, commit e18f48eba6b3 | LGPL-2.1-or-later; see section 5 | app root | https://chromium.googlesource.com/chromium/third_party/ffmpeg |
| Microsoft DirectX Shader Compiler (`dxcompiler.dll`, `dxil.dll`), `d3dcompiler_47.dll` (Windows) | 1.8.2505.0 / 101.7.2308.24 / 10.0.26100.4654 | Ship as part of Electron and are covered by `LICENSES.chromium.html` | app root | https://github.com/microsoft/DirectXShaderCompiler |
| Squirrel.Mac, Mantle, ReactiveObjC (Mac, part of Electron; Syllorbit does not use them) | commits 0e5d146ba131, 78d3966b3c33, 74ab5baccc6f | MIT (`licenses/runtime/Squirrel.Mac-LICENSE.txt`, `Mantle-LICENSE.txt`, `ReactiveObjC-LICENSE.txt`) | `Contents/Frameworks` | https://github.com/Squirrel/Squirrel.Mac, https://github.com/Mantle/Mantle, https://github.com/ReactiveCocoa/ReactiveObjC |
| `elevate.exe` (Windows, added by electron-builder) | 1.0.0.2894 | MIT, Johannes Passing | resources | https://github.com/jpassing/elevate |
| NSIS installer program with `System.dll`, `nsDialogs.dll`, `nsExec.dll` (Windows) | 3.0.4.1 | Zlib-style NSIS licence (`licenses/runtime/NSIS-COPYING.txt`) | Setup | https://nsis.sourceforge.io |
| StdUtils plug-in (Windows) | 1.14 | LGPL-2.1-or-later; see section 5 | Setup | https://github.com/lordmulder/stdutils |
| nsis7z plug-in, with 7-Zip code (Windows) | 19.00 | LGPL-2.1-or-later; see section 5 | Setup | https://nsis.sourceforge.io/Nsis7z_plug-in |
| UAC plug-in (Windows) | 0.2.4c | Zlib (`licenses/runtime/UAC-plug-in-LICENSE.txt`) | Setup | https://nsis.sourceforge.io/UAC_plug-in |
| WinShell plug-in (Windows) | 20121005 | "Freeware", as its page says; it has no licence file | Setup | https://nsis.sourceforge.io/WinShell_plug-in |
| React, React DOM, Scheduler | 19.3.1 / 19.3.1 / 0.28.0 | MIT | asar (also compiled into `dist/assets/main-*.js`) | https://github.com/facebook/react |

### 2.2 Text-to-speech and MP3 export (Node)

| Component | Version | Licence (SPDX) | Ships in | Upstream |
|---|---|---|---|---|
| `@echogarden/espeak-ng-emscripten` (eSpeak NG engine and language data) | 0.3.5 | GPL-3.0-or-later; see section 3 | unpacked | https://github.com/echogarden-project/espeak-ng-emscripten |
| `kokoro-js` (library and 54 voice files in `voices/`) | 1.2.1 | Apache-2.0 | asar | https://github.com/hexgrad/kokoro |
| Kokoro model weights `onnx-community/Kokoro-82M-v1.0-ONNX` | fp32 ONNX file, fetched on first use | Apache-2.0 (Hugging Face model card metadata) | runtime download | https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX |
| `@huggingface/transformers` | 3.8.1 | Apache-2.0 | asar | https://github.com/huggingface/transformers.js |
| `@huggingface/jinja` | 0.5.13 | MIT | asar | https://github.com/huggingface/huggingface.js |
| `onnxruntime-node` | 1.21.0 | MIT; `licenses/npm/onnxruntime-LICENSE.txt` and its third-party notices | unpacked | https://github.com/microsoft/onnxruntime |
| `onnxruntime-common` | 1.21.0 and 1.22.0-dev.20250409-89f8206ba4 | MIT; same licence file | asar | https://github.com/microsoft/onnxruntime |
| `onnxruntime-web` | 1.22.0-dev.20250409-89f8206ba4 | MIT; same licence file | asar | https://github.com/microsoft/onnxruntime |
| `@breezystack/lamejs` (JavaScript version of the LAME MP3 encoder) | 1.2.7 | LGPL-3.0; see section 5 | asar | https://github.com/shijinyu/lamejs |

### 2.3 Other Node packages (all in asar)

| Component | Version | Licence (SPDX) | Upstream |
|---|---|---|---|
| `@isaacs/fs-minipass` | 4.0.1 | ISC | https://github.com/npm/fs-minipass |
| `@protobufjs/aspromise`, `base64`, `path`, `utf8` | 1.1.2 | BSD-3-Clause | https://github.com/protobufjs/protobuf.js |
| `@protobufjs/codegen` | 2.0.5 | BSD-3-Clause | https://github.com/protobufjs/protobuf.js |
| `@protobufjs/eventemitter`, `fetch` | 1.1.1 | BSD-3-Clause | https://github.com/protobufjs/protobuf.js |
| `@protobufjs/float` | 1.0.2 | BSD-3-Clause | https://github.com/protobufjs/protobuf.js |
| `@protobufjs/pool` | 1.1.0 | BSD-3-Clause | https://github.com/protobufjs/protobuf.js |
| `protobufjs` | 7.6.6 | BSD-3-Clause | https://github.com/protobufjs/protobuf.js |
| `@types/node` | 24.19.2 | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `undici-types` | 7.24.6 | MIT | https://github.com/nodejs/undici |
| `boolean` | 3.2.0 | MIT | https://github.com/thenativeweb/boolean |
| `chownr` | 3.0.0 | BlueOak-1.0.0 | https://github.com/isaacs/chownr |
| `minipass` | 7.1.3 | BlueOak-1.0.0 | https://github.com/isaacs/minipass |
| `tar` | 7.5.23 | BlueOak-1.0.0 | https://github.com/isaacs/node-tar |
| `yallist` | 5.0.0 | BlueOak-1.0.0 | https://github.com/isaacs/yallist |
| `minizlib` | 3.1.0 | MIT | https://github.com/isaacs/minizlib |
| `define-data-property` | 1.1.4 | MIT | https://github.com/ljharb/define-data-property |
| `define-properties` | 1.2.1 | MIT | https://github.com/ljharb/define-properties |
| `detect-libc` | 2.1.2 | Apache-2.0 | https://github.com/lovell/detect-libc |
| `detect-node` | 2.1.0 | MIT | https://github.com/iliakan/detect-node |
| `es-define-property` | 1.0.1 | MIT | https://github.com/ljharb/es-define-property |
| `es-errors` | 1.3.0 | MIT | https://github.com/ljharb/es-errors |
| `es6-error` | 4.1.1 | MIT | https://github.com/bjyoungblood/es6-error |
| `escape-string-regexp` | 4.0.0 | MIT | https://github.com/sindresorhus/escape-string-regexp |
| `flatbuffers` | 25.9.23 | Apache-2.0 | https://github.com/google/flatbuffers |
| `global-agent` | 3.0.0 | BSD-3-Clause | https://github.com/gajus/global-agent |
| `globalthis` | 1.0.4 | MIT | https://github.com/ljharb/System.global |
| `gopd` | 1.2.0 | MIT | https://github.com/ljharb/gopd |
| `guid-typescript` | 1.0.9 | ISC (package.json; no licence file in package) | https://github.com/NicolasDeveloper/guid-typescript |
| `has-property-descriptors` | 1.0.2 | MIT | https://github.com/inspect-js/has-property-descriptors |
| `json-stringify-safe` | 5.0.1 | ISC | https://github.com/isaacs/json-stringify-safe |
| `long` | 5.3.2 | Apache-2.0 | https://github.com/dcodeIO/long.js |
| `matcher` | 3.0.0 | MIT | https://github.com/sindresorhus/matcher |
| `object-keys` | 1.1.1 | MIT | https://github.com/ljharb/object-keys |
| `platform` | 1.3.6 | MIT | https://github.com/bestiejs/platform.js |
| `roarr` | 2.15.4 | BSD-3-Clause | https://github.com/gajus/roarr |
| `semver` | 7.8.6 | ISC | https://github.com/npm/node-semver |
| `semver-compare` | 1.0.0 | MIT | https://github.com/substack/semver-compare |
| `serialize-error` | 7.0.1 | MIT | https://github.com/sindresorhus/serialize-error |
| `sprintf-js` | 1.1.3 | BSD-3-Clause | https://github.com/alexei/sprintf.js |
| `type-fest` | 0.13.1 | MIT OR CC0-1.0 | https://github.com/sindresorhus/type-fest |

`phonemizer`, `sharp`, `@img/*` (with libvips) and `DirectML.dll` are installed with these packages on a developer's computer but are left out of the app.

### 2.4 Speech worker (`whisper` folder)

Where the Windows and Mac apps use different versions, both are given. The licence text is the same for both unless stated.

| Component | Windows | Mac | Licence (SPDX) | Upstream |
|---|---|---|---|---|
| CPython and its standard library | 3.11.9 | 3.11.9 | PSF-2.0 | https://www.python.org |
| OpenSSL | 3.0.13 | 3.0.13 | Apache-2.0 | https://www.openssl.org |
| libffi, bzip2 | as in Python 3.11.9 | same | MIT; bzip2 licence (both in the Python licence file) | https://www.python.org |
| SQLite | 3.45.1 | 3.45.1 | Public domain | https://www.sqlite.org |
| XZ (liblzma, inside Python) | as in Python 3.11.9 | 5.2.3 | Public domain | https://tukaani.org/xz/ |
| ncurses | not used | 5.9 | MIT-style (`licenses/runtime/ncurses-LICENSE.txt`) | https://invisible-island.net/ncurses/ |
| Microsoft Visual C++ runtime (`vcruntime140*.dll`, `msvcp140*.dll`) | 14.x | not used | Microsoft redistributable terms; see section 10 | https://visualstudio.microsoft.com |
| PyInstaller start program | 6.22.3 | 6.22.3 | GPL-2.0-or-later with an exception that allows apps under any licence | https://pyinstaller.org |
| faster-whisper | 1.2.1 | 1.2.1 | MIT | https://github.com/SYSTRAN/faster-whisper |
| Silero VAD model (`silero_vad_v6.onnx`) | v6 | v6 | MIT | https://github.com/snakers4/silero-vad |
| CTranslate2 | 4.9.0 | 4.9.5 | MIT; parts built into it are in `licenses/python/ctranslate2-third-party.txt` | https://github.com/OpenNMT/CTranslate2 |
| Intel oneDNN (inside CTranslate2) | 3.1.1 | 3.5.3, Intel Macs only | Apache-2.0 | https://github.com/uxlfoundation/oneDNN |
| Intel oneMKL (inside CTranslate2) | 2025.3.0 | 2023.2, Intel Macs only | Intel Simplified Software License; see section 7 | https://www.intel.com |
| LLVM OpenMP runtime (`libomp.dll`, `libomp.dylib`) | 23.1.7 | 23.1.7, Intel Macs only | Apache-2.0 WITH LLVM-exception; see section 7 | https://openmp.llvm.org |
| OpenMP adapter (`libiomp5md.dll`), made by Harvionyx with the Zig compiler | 1.4.0 | not used | MIT; includes a few small functions from Zig 0.15.2, MIT (`licenses/runtime/Zig-LICENSE.txt`) | https://github.com/harwindersingh2482/syllorbit |
| NVIDIA CUDA runtime (inside CTranslate2) | 12.x | not used | NVIDIA CUDA Toolkit licence; see section 8 | https://developer.nvidia.com/cuda-toolkit |
| MinGW-w64 runtime and GCC runtime (inside the FFmpeg files) | as in the build tools | not used | MIT, BSD and similar (`licenses/runtime/MinGW-w64-runtime.txt`); GPL-3.0-or-later WITH GCC-exception-3.1 | https://www.mingw-w64.org |
| PyAV, built by Harvionyx | 18.1.1 | 18.1.1 | BSD-3-Clause | https://github.com/PyAV-Org/PyAV |
| FFmpeg, built by Harvionyx | 8.1.4 | 8.1.4 | LGPL-2.1-or-later; see section 5 | https://ffmpeg.org |
| NumPy | 2.4.6 | 2.4.6 | BSD-3-Clause AND 0BSD AND MIT AND Zlib AND CC0-1.0 | https://numpy.org |
| OpenBLAS with LAPACK (inside NumPy) | as in NumPy 2.4.6 | not used; macOS has its own | BSD-3-Clause; includes the GCC runtime under GPL-3.0-or-later WITH GCC-exception-3.1 (all in NumPy's licence file) | https://github.com/OpenMathLib/OpenBLAS |
| ONNX Runtime (Python) | 1.32.0 | 1.32.0; 1.23.2 on Intel Macs | MIT | https://github.com/microsoft/onnxruntime |
| tokenizers | 0.23.3 | 0.23.3 | Apache-2.0 | https://github.com/huggingface/tokenizers |
| huggingface_hub | 2.4.0 | 2.8.0 | Apache-2.0 | https://github.com/huggingface/huggingface_hub |
| hf-xet | 1.8.0 | 1.8.2 | Apache-2.0 | https://github.com/huggingface/xet-core |
| httpx2, httpcore2 | 2.16.2 | 2.18.2 | BSD-3-Clause | https://github.com/pydantic/httpx2 |
| anyio | 4.16.0 | 4.16.0 | MIT | https://github.com/agronholm/anyio |
| h11 | 0.16.0 | 0.16.0 | MIT | https://github.com/python-hyper/h11 |
| idna | 3.20 | 3.22 | BSD-3-Clause | https://github.com/kjd/idna |
| truststore | 0.10.5 | 0.10.5 | MIT | https://github.com/sethmlarson/truststore |
| click | 8.5.1 | 8.5.1 | BSD-3-Clause | https://github.com/pallets/click |
| colorama | 0.4.6 | not used | BSD-3-Clause | https://github.com/tartley/colorama |
| filelock | 4.2.12 | 4.7.0 | MIT | https://github.com/tox-dev/filelock |
| fsspec | 2026.9.0 | 2026.9.0 | BSD-3-Clause | https://github.com/fsspec/filesystem_spec |
| packaging | 26.3 | 26.4 | Apache-2.0 OR BSD-2-Clause | https://github.com/pypa/packaging |
| PyYAML | 6.0.3 | 6.0.5 | MIT | https://pyyaml.org |
| tqdm | 4.70.1 | 4.70.2 | MPL-2.0 AND MIT; see section 6 | https://github.com/tqdm/tqdm |
| typing_extensions | 4.16.0 | 4.16.0 | PSF-2.0 | https://github.com/python/typing_extensions |
| flatbuffers, protobuf | not in the app | 26.12.11, 7.37.1 | Apache-2.0; BSD-3-Clause | https://github.com/google/flatbuffers, https://github.com/protocolbuffers/protobuf |
| sympy, mpmath, coloredlogs, humanfriendly | not used | 1.14.0, 1.3.0, 15.0.1, 10.1, Intel Macs only | BSD-3-Clause; BSD-3-Clause; MIT; MIT | https://www.sympy.org, https://mpmath.org, https://github.com/xolox |

### 2.5 Downloaded at runtime (not in the installer)

| Component | Licence (SPDX) | When it is fetched | Source |
|---|---|---|---|
| Whisper models `Systran/faster-whisper-tiny`, `-base`, `-small`, `-small.en`, `-medium`, `-medium.en` | MIT (Hugging Face model card metadata) | When the user picks that model | https://huggingface.co/Systran |
| `Systran/faster-distil-whisper-large-v3` | MIT (Hugging Face model card metadata) | When the user picks that model | https://huggingface.co/Systran/faster-distil-whisper-large-v3 |
| `mobiuslabsgmbh/faster-whisper-large-v3-turbo` | MIT (Hugging Face model card metadata) | When the user picks that model | https://huggingface.co/mobiuslabsgmbh/faster-whisper-large-v3-turbo |
| Kokoro weights `onnx-community/Kokoro-82M-v1.0-ONNX` | Apache-2.0 (Hugging Face model card metadata) | First use of read-aloud | https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX |
| NVIDIA cuBLAS (`nvidia-cublas-cu12`, newest 12.x Windows package) | NVIDIA CUDA Toolkit licence | Only when the user asks for the GPU pack | https://pypi.org/project/nvidia-cublas-cu12/ |
| NVIDIA cuDNN (`nvidia-cudnn-cu12`, newest 9.x Windows package) | NVIDIA cuDNN licence, inside that package | Only when the user asks for the GPU pack | https://pypi.org/project/nvidia-cudnn-cu12/ |

### 2.6 Harvionyx's own files and fonts

`HarvionyxKeyboardHook.exe` (C# helper built from `native/`), the browser extension in `resources/browser-extension`, the icons and the renderer code are Harvionyx's own work under the project's MIT licence.

No font files ship. The stylesheets contain no `@font-face` rules and no web-font links; the app uses fonts already on the user's system.

## 3. eSpeak NG (GPL-3.0-or-later)

Reading text aloud uses eSpeak NG, copyright (C) Jonathan Duddington, Reece H. Dunn, Juho Hiltunen, Gilles Casse and other contributors, named in its source files. It is free software under the GNU General Public License, version 3 or later, and comes without any warranty. The licence text is `licenses/texts/GPL-3.0.txt` and also `COPYING` next to the engine.

- One unchanged copy ships: `@echogarden/espeak-ng-emscripten` 0.3.5, built from commit `b723b62cb78f7e861a1bb4408b00d49db84afeac` of https://github.com/echogarden-project/espeak-ng.
- It runs in the app's read-aloud process, which is separate from the main app and exchanges messages with it. The files that work together in that process (`electron/speech-worker.cjs`, `electron/voice-parts.cjs`, Kokoro, Transformers.js, ONNX Runtime and eSpeak NG) may be used, changed and passed on, taken as a whole, under the GNU General Public License, version 3 or later. Each of the other files is also available under its own licence.
- No closed-source library is loaded in that process.
- Its source and build scripts are in the source package; see `SOURCE_CODE.md`.

## 4. Kokoro (Apache-2.0)

`kokoro-js` 1.2.1 and its 54 voice files are Apache-2.0. The voice model `onnx-community/Kokoro-82M-v1.0-ONNX` (Apache-2.0, based on `hexgrad/Kokoro-82M`) is not in the app; it is downloaded from Hugging Face when reading aloud is first used. The licence text is `licenses/texts/Apache-2.0.txt`.

Syllorbit replaces one step of `kokoro-js` while it runs: speech sounds come from the eSpeak NG copy in section 3, not from the `phonemizer` package.

## 5. FFmpeg, lamejs and the installer plug-ins (LGPL)

Syllorbit uses these libraries under the GNU Lesser General Public License. All of them stay separate files that you can replace; `SOURCE_CODE.md` says how. You may change them for your own use and take the app apart to debug such changes.

- **FFmpeg 8.1.4** in the speech worker, copyright (c) 2000-2026 the FFmpeg developers, LGPL-2.1-or-later. Harvionyx builds it from the unchanged release without GPL parts and without outside codec libraries. It only reads audio.
- **FFmpeg in Electron**, LGPL-2.1-or-later, built by the Electron project from Chromium's copy.
- **lamejs 1.2.7**, LGPL-3.0, a JavaScript version of the LAME MP3 encoder (https://lame.sourceforge.io). It writes MP3 files.
- **StdUtils 1.14**, Copyright (C) 2004-2018 LoRd_MuldeR, LGPL-2.1-or-later. An unchanged plug-in of the Windows installer; its author allows that in any installer (`licenses/runtime/StdUtils-LICENSE.txt`).
- **nsis7z 19.00**, by Nik Medved, Marek Mizanin and Stuart Welch, with code from 7-Zip, Copyright (C) 1999-2019 Igor Pavlov, LGPL-2.1-or-later. An unchanged plug-in that unpacks the app during installation. It holds no RAR code (`licenses/runtime/nsis7z-LICENSE.txt`).

Licence texts: `licenses/texts/LGPL-2.1.txt`, `licenses/texts/LGPL-3.0.txt`, `licenses/texts/GPL-3.0.txt`, `licenses/runtime/FFmpeg-LICENSE.md`. FFmpeg is a trademark of Fabrice Bellard, originator of the FFmpeg project.

## 6. tqdm (MPL-2.0 and MIT)

tqdm ships unchanged. Its source is in the source package and at https://github.com/tqdm/tqdm.

## 7. Intel oneMKL and the LLVM OpenMP runtime

**Intel oneMKL.** The speech worker on Windows and on Macs with an Intel processor contains Intel oneMKL, inside the CTranslate2 library. Copyright (C) Intel Corporation. It is not on Macs with Apple Silicon. It is passed on to you only as part of Syllorbit and under Intel's own terms, `licenses/vendor/Intel-Simplified-Software-License.txt`. By using Syllorbit you agree, for this Intel code only, that:

- you do not reverse engineer, decompile or disassemble it, except where the law allows it regardless of such a term;
- Intel gives no warranty for it, and Intel's liability is limited as its licence states.

**LLVM OpenMP runtime.** CTranslate2 is published with Intel's OpenMP runtime. Syllorbit does not pass that file on. It uses the OpenMP runtime of the LLVM project instead, unchanged, as built by conda-forge (`llvm-openmp` 23.1.7). On the Mac only its library path and signature differ. Licence: `licenses/vendor/LLVM-OpenMP-LICENSE.txt`.

On Windows the CTranslate2 library asks for a file with the name `libiomp5md.dll`. The file with that name in Syllorbit is not Intel's. It is a small adapter written by Harvionyx that hands the work to `libomp.dll`; its source is `scripts/openmp/adapter.c` in Syllorbit's source code.

## 8. NVIDIA files

**In the Windows app.** The CTranslate2 library contains the NVIDIA CUDA runtime, which NVIDIA allows software makers to include. It is used only with an NVIDIA graphics card and is passed on under `licenses/vendor/NVIDIA-CUDA-LICENSE.txt`. By using Syllorbit you agree, for this NVIDIA code only, not to reverse engineer, decompile or disassemble it except where the law allows it regardless, and not to remove its notices. NVIDIA gives no warranty for it. The cuDNN file that comes with CTranslate2 is left out.

**GPU pack.** NVIDIA's larger libraries are not in the app. When you choose to download the GPU pack, your computer fetches them from NVIDIA's own packages on PyPI, and NVIDIA's licence agreements apply between you and NVIDIA.

## 9. ONNX Runtime, CTranslate2 and Whisper models (MIT)

ONNX Runtime ships in the read-aloud process (1.21.0) and in the speech worker (1.32.0, or 1.23.2 on Intel Macs). Licences and third-party notices are in `licenses/npm/` and `licenses/python/`. The CTranslate2 and Silero VAD licences are in `licenses/python/`.

Whisper speech models are not in the app. The model you choose is downloaded from Hugging Face; its publisher states the MIT licence.

## 10. Python and the Microsoft runtime

The speech worker contains Python 3.11.9 under the PSF licence, `licenses/runtime/Python-3.11-LICENSE.txt`, which also covers bzip2 and libffi. OpenSSL is under `licenses/runtime/OpenSSL-LICENSE.txt`.

On Windows the app contains Microsoft Visual C++ runtime files. Microsoft allows them to be passed on as part of an app. They may be used only with the app and may not be reverse engineered, except where the law allows it regardless.

## 11. Electron and Chromium

Electron 40.10.6 is under the MIT licence. On Windows, `LICENSE.electron.txt` and `LICENSES.chromium.html` are next to `Syllorbit.exe` and list everything in Chromium. On a Mac they are in the `Resources` folder of the app.

## 12. No warranty

The open-source parts come without any warranty, to the extent the law allows, as their licences state.
