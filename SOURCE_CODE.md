# Source code of the open-source parts in Syllorbit

Syllorbit is made by Harvionyx. Its own source code is public under the MIT licence:
https://github.com/harwindersingh2482/syllorbit (each release has a tag such as `v1.4.0`).

The Syllorbit apps also contain parts made by others whose licences entitle you to their source code. For every release, that source is one file on the same page as the downloads:

**`Syllorbit-<version>-source-of-bundled-parts.zip`** on https://github.com/harwindersingh2482/syllorbit/releases

It is free, needs no account, and stays there for as long as the downloads of that version do. It holds the source files themselves, not links.

## What is in it

| Part in the app | Licence | Source in the package |
|---|---|---|
| eSpeak NG, which turns text into speech sounds (`node_modules/@echogarden/espeak-ng-emscripten`) | GPL-3.0-or-later | `sources/espeak-ng/` |
| FFmpeg 8.1.4, which reads audio files (`avcodec`, `avformat` and five more libraries in the `whisper` folder) | LGPL-2.1-or-later | `sources/ffmpeg/` |
| FFmpeg inside Electron (`ffmpeg.dll`, `libffmpeg.dylib`) | LGPL-2.1-or-later | `sources/electron-ffmpeg/` |
| lamejs 1.2.7, which writes MP3 files (`node_modules/@breezystack/lamejs`) | LGPL-3.0 | `sources/lamejs/` |
| tqdm (in the `whisper` folder) | MPL-2.0 and MIT | `sources/tqdm/` |
| StdUtils 1.14 and nsis7z 19.00, two plug-ins inside the Windows installer and uninstaller | LGPL-2.1-or-later | `sources/installer/` |

`SHA256SUMS.txt` lists the checksum of every file. `syllorbit/scripts/source/sources.json` names the exact version or commit and where each file was taken from.

## How each part was built

**eSpeak NG.** `espeak-ng-b723b62cb78f.tar.gz` is the exact source. Its script `build-emscripten.sh`, run with Emscripten 3.1.71, makes `espeak-ng.js` and `espeak-ng.data`. `syllorbit/scripts/source/verify-espeak.sh` repeats that build and compares the result with the shipped files:

- The engine is identical to the one in version 0.3.3 of the package.
- The shipped version 0.3.5 differs from that in five places. Its author edited, by hand, the function that finds the data file, and spacing around it. `espeak-ng-0.3.3.js` and the package source are both included, so the edit can be seen in full.
- 458 of the 459 language data files are identical. The compiled Thai dictionary holds the same bytes with some entries in another order. Syllorbit does not read Thai aloud.

Syllorbit does not change eSpeak NG. The file that calls it is `electron/voice-parts.cjs`, also included.

**FFmpeg 8.1.4 and PyAV 18.1.1.** Harvionyx builds these for Syllorbit with `syllorbit/scripts/decoder/build-ffmpeg.sh` and `build-pyav.sh`, on GitHub's computers as described in `build-decoder.yml`. FFmpeg is not changed. It is built without `--enable-gpl`, `--enable-nonfree` or `--enable-version3` and without any outside codec library, so it holds no x264 or x265.

**FFmpeg inside Electron 40.10.6.** The Electron project builds this one together with Chromium 144.0.7559.236, using the settings `ffmpeg_branding = "Chrome"` and `proprietary_codecs = true`. The package holds Chromium's copy of FFmpeg with its build settings, and the one change Electron makes to it.

**lamejs.** The package on npm is built from the included source with `vite build`. Syllorbit does not change it. A fresh build of this source wrote exactly the same MP3 files as the shipped one in four test settings.

**tqdm** ships unchanged as Python code. The Windows and Mac apps use two slightly different versions; both are included.

**The installer plug-ins** `StdUtils.dll` and `nsis7z.dll` are the unchanged files their makers published. `StdUtils.2018-10-27.sources.tbz2` is the source its maker released with that file. `nsis7z` is built by unpacking `7z1900-src.7z` (7-Zip 19.00) and then `Nsis7z_19.00.7z` into the same folder and opening `CPP/7zip/Bundles/Nsis7z/Nsis7z.sln`; that archive also holds the finished file.

## Using your own version

You may change these libraries for your own use and take the app apart as far as you need to make and debug such a change.

- **FFmpeg in the speech worker:** replace the files of the same name in `resources\whisper\_internal\av.libs` (Windows) or inside `Syllorbit.app/Contents/Resources/whisper` (Mac).
- **FFmpeg in Electron:** replace `ffmpeg.dll` next to `Syllorbit.exe`, or `libffmpeg.dylib` inside the Electron framework of the Mac app.
- **eSpeak NG:** replace the files in `resources/app.asar.unpacked/node_modules/@echogarden/espeak-ng-emscripten`.
- **lamejs:** unpack `resources/app.asar` with `npx @electron/asar extract app.asar app`, replace the file, and pack it again with `npx @electron/asar pack app app.asar`. The app does not check the archive.
- **Installer plug-ins:** put your files into electron-builder's `nsis-resources` folder, `plugins/x86-unicode`, and build the installer from Syllorbit's source with `npm run package:windows`.
- **On a Mac,** sign the app again afterwards so that macOS starts it: `codesign --force --deep --sign - Syllorbit.app`.

The next update of Syllorbit replaces these files again. You can turn updates off in Settings.

## Questions

Open an issue at https://github.com/harwindersingh2482/syllorbit/issues.
