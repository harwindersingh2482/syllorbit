# Licensing review for Syllorbit 1.4.0

Checked on 26 December 2026, for the Windows app and both Mac apps. This is an engineering review, not legal advice. It replaces the review of version 0.8.0, which is in the Git history.

## Result

The causes of the earlier "not ready" verdict are removed or answered, and `scripts/check-parts.cjs` passes on the Windows installer and on both Mac apps. [release-1.4.md](release-1.4.md) names the exact files and the commits they were built from. The source package for exactly these files is made. Two things are left before the public release, and only the owner can do them:

1. Read the points in "Decisions for the owner", above all NVIDIA's terms in point 2, and accept them or say what should change.
2. Sign the packages with the release key.

## What changed since 1.3.0

| Earlier problem | Now |
|---|---|
| Two copies of eSpeak NG (GPL). The source of the one inside `phonemizer` could not be identified. | `phonemizer` is left out. One copy ships, and its exact source is known and included. |
| x264 and x265 (GPL) in the speech worker, in one program with closed Intel and NVIDIA code. The GPL does not allow that mix, and source code would not have repaired it. | The worker uses an FFmpeg built for Syllorbit without them, under LGPL-2.1-or-later. |
| FFmpeg called itself LGPL although it was linked to x264 and x265. | PyAV's build project changes FFmpeg's own licence check. Syllorbit no longer uses that build. |
| NVIDIA `cudnn64_9.dll` without a licence. | Left out. Nothing in the worker refers to it, and recognition works without it. |
| Microsoft `DirectML.dll`, not needed and without terms. | Left out. Read-aloud uses the processor only. |
| `sharp` and libvips (LGPL), never used. | Left out. |
| PyAV 18.1.0 (Windows), which its makers withdrew because of a memory error with some audio files. | PyAV 18.1.1, which repairs that. |
| Two LGPL plug-ins inside the Windows installer itself, StdUtils and nsis7z, not mentioned anywhere. | Named, with licence texts and source. The other files in the installer were looked at too. |
| Three MIT frameworks that Electron puts into the Mac app, not mentioned anywhere. | Named, with licence texts. |
| Intel's OpenMP file, under terms that allow only files on a list nobody could find for these versions. | Replaced by the open-source OpenMP runtime of the LLVM project. |
| Most licence texts missing; Mac app never reviewed. | All texts are in `licenses/`; the notices cover all three apps. |
| Mac package versions were not fixed, so each build could differ. | Fixed in `macos/python/requirements-mac.lock.txt`. |
| Nothing stopped such parts from coming back. | `scripts/check-parts.cjs` stops the build. It also stops at any library it does not know, in the app and in the Windows installer. |

## Source code for the exact files

`scripts/source/make-source-package.py` makes `Syllorbit-<version>-source-of-bundled-parts.zip`. It holds the sources themselves, each checked against a fixed checksum in `scripts/source/sources.json`. `scripts/update-release.cjs sign` refuses to work without it.

| Part | How the source was tied to the shipped file |
|---|---|
| eSpeak NG | Rebuilt on GitHub from commit `b723b62cb78f` with Emscripten 3.1.71 ([run 51822399211](https://github.com/harwindersingh2482/syllorbit/actions/runs/51822399211)). The engine is identical to package version 0.3.3. The shipped 0.3.5 differs in five places its author edited by hand; both versions are included. 458 of 459 data files are identical. The Thai dictionary has the same bytes in another order. |
| FFmpeg 8.1.4, PyAV 18.1.1 | Built by this project from the official releases. The FFmpeg signature was checked. |
| FFmpeg in Electron | Commit named by Chromium 144.0.7559.236, plus Electron's one change. Not rebuilt here: that needs a full Chromium build. |
| lamejs 1.2.7 | A fresh build of the source wrote identical MP3 files in four settings. |
| tqdm | The published source of both versions used. |
| StdUtils 1.14, nsis7z 19.00 (installer) | Each file in the installer is byte for byte the one in its maker's archive. StdUtils publishes the matching source next to it; the nsis7z archive holds its own source, and the 7-Zip 19.00 source it builds on is included. Not rebuilt here. |

## How the licences fit together

- **Main app.** Harvionyx's own code, MIT.
- **Read-aloud process.** Runs eSpeak NG (GPL-3.0-or-later) together with MIT and Apache-2.0 code. All of that may be combined under GPL-3.0. No closed library is loaded there any more. `THIRD_PARTY_NOTICES.md` offers this process as a whole under GPL-3.0-or-later.
- **Speech worker.** A separate program that talks to the app over standard input and output. It holds LGPL, MIT, BSD, Apache and MPL parts and the closed Intel and NVIDIA code. It holds no GPL part, except for PyInstaller's start program and the GCC runtime, whose exceptions allow this.

## Intel and NVIDIA

- **Intel oneMKL** (Windows and Intel Macs): the Intel Simplified Software License allows passing it on with its copyright notice and terms.
- **OpenMP:** CTranslate2 is published with Intel's OpenMP file. Intel allows passing it on only as a file on Intel's redistributable list, and no list was found for the two exact versions. Syllorbit no longer ships it. `scripts/openmp/replace.py` puts LLVM's runtime (Apache-2.0 with LLVM exception) in its place while the speech worker is built:
  - The published CTranslate2 library is used unchanged on Windows, so Intel oneMKL, the NVIDIA support and all calculations stay as they were.
  - On Windows the library asks for 22 functions in `libiomp5md.dll`. LLVM's runtime has 19 of them. The other three belong to Microsoft's compiler; a small adapter of our own, `scripts/openmp/adapter.c`, provides them on top of LLVM's functions and passes the 19 on. It carries the file name the library asks for and holds nothing of Intel's.
  - On Intel Macs LLVM's runtime has all 21 functions. Only the name of the file to load is changed in the CTranslate2 library.
  - Every download has a fixed checksum, the adapter is tested during the build, and `scripts/check-parts.cjs` stops at Intel's file or at any other build of these files.
  - Microsoft's own copy of the LLVM runtime (`libomp140.x86_64.dll`) was not used: [Microsoft says](https://learn.microsoft.com/en-us/cpp/build/reference/openmp-enable-openmp-2-0-support) it may not be passed on.
- **NVIDIA CUDA runtime** (Windows): part of CTranslate2. NVIDIA's CUDA licence lists it as a part that software makers may pass on, under similar terms.
- **GPU pack:** the user's computer downloads it from NVIDIA's packages. The app now names NVIDIA's two licences next to the button and links to them.

## Decisions for the owner

1. **Describing the packaged app.** Proposed: Harvionyx's own source stays MIT; the read-aloud process inside the app is offered as a whole under GPL-3.0-or-later; every other part keeps its own licence. Some lawyers and the Free Software Foundation could argue that the GPL covers more of the app. Because all of Harvionyx's code is public and MIT, that would change the label, not what users may do. Nobody can ship this app as closed source while it contains eSpeak NG.
2. **Accepting terms.** Proposed: installing or using Syllorbit accepts the terms of the parts made by others. The Intel and NVIDIA licences ask for this.
   NVIDIA's licence also binds the publisher: it asks for a defence against claims that come from use outside its terms (lines 314 to 324 of `licenses/vendor/NVIDIA-CUDA-LICENSE.txt`). The owner should read it before publishing. The wider duty in Intel's OpenMP terms is gone together with that file.
3. **Older downloads.** The owner decided on 26 December 2026 to keep them for now. Versions up to 1.3.0 are public and still hold the earlier parts: x264 and x265 next to closed code, an eSpeak NG copy with unknown source, and no offer of source. A source package cannot repair them. Still proposed for later: once 1.4.0 is public and installed apps can update to it, remove the installers of the older releases and keep their notes. The steps for going back from 1.4 to 1.3.0 in [release-1.4.md](release-1.4.md) need the 1.3.0 installer, so they would then work only for people who still have that file.

## Still open

- The LGPL lets people take a program apart to debug their own change to FFmpeg. The notices allow that for everything except the Intel and NVIDIA files in the same program. A lawyer should confirm that this is enough.
- `WinShell.dll`, a 3 KB helper in the installer, is called "Freeware" by its page and has no licence file. electron-builder puts it into every installer it makes. It only sets the program's name on shortcuts.
- Voice and speech models are downloaded from Hugging Face. Their licences are what the uploader states.
- The Windows files are not code-signed and the Mac apps are not notarized. This is not a licence matter.
- A lawyer has not looked at any of this.

## For every release

1. After changing any package, update the lock files, `THIRD_PARTY_NOTICES.md` and `licenses/`.
2. After changing eSpeak NG, FFmpeg, PyAV, Electron, electron-builder, lamejs or tqdm, update `scripts/source/sources.json`, run `make-source-package.py --pin`, and correct `SOURCE_CODE.md`.
3. Build. `check-parts.cjs` runs as part of it.
4. Publish the source package together with the apps, never later.
