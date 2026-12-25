# Syllorbit 1.4: what changed and how it was checked

Date: 26 December 2026. This is the handover for the 1.4 upgrade: what was done for each requirement, which test shows it, how to go back, and what nobody has checked yet.

Three words are used on purpose:

- **Tested**: a check ran and passed on this Windows computer.
- **Not verified**: the code is there, but the check needs hardware, people or a system that was not available.
- **Deferred**: not built.

## Requirements and tests

### Your data

| Requirement | State | Where | Check |
| --- | --- | --- | --- |
| No silent limit of 500 notes; long transcripts and many marks | Tested | `electron/meeting-notes-store.cjs` | `tests/meeting-notes-store.test.ts` (501 and 5,000 notes, a 4-hour transcript, more than 200 marks) |
| No silent limit of dictation history | Tested | `electron/history-store.cjs` | 1,001 rows |
| Recording is on disk while it runs; recovery after a crash | Tested | `electron/meeting-journal.cjs`, `src/audio/recording-writer.ts` | `tests/meeting-capture.e2e.cjs` ends the real app during a recording, then recovers, continues, transcribes and plays it |
| Damaged part, full disk, failed finish | Tested with simulated failures | same | journal unit tests |
| Parts of one meeting share one timeline | Tested | `electron/meeting-model.cjs` | unit tests; end-to-end playback in both parts |
| A 1.3.0 profile opens unchanged, and can be restored | Tested | `electron/meeting-notes-store.cjs` | `tests/upgrade-from-1.3.test.ts`, `tests/packaged.e2e.cjs` |
| A damaged settings file no longer stops the start; every readable setting is kept, with an exact copy of the old file | Tested | `electron/settings-store.cjs` | `tests/settings-store.test.ts`, `tests/settings-recovery.test.tsx`, `tests/settings-recovery.e2e.cjs` (packaged app: one unknown value, file cut off in the middle, file held by another program) |
| Dictation goes to the field where it started, or becomes a draft; never into a password field unasked | Tested | `electron/writing-target.cjs` | `tests/writing-target.test.ts`, `tests/paste-target.e2e.cjs` |
| The clipboard is put back after a paste | Tested | `native/ClipboardKeeper.cs`, `electron/text-inserter.cjs` | `tests/clipboard.e2e.cjs` on the real Windows clipboard |

### Privacy

| Requirement | State | Check |
| --- | --- | --- |
| Words read from the screen never go to an online speech service | Tested | `tests/regression-probe.cjs`, `tests/dictation-pipeline.test.ts` |
| "Keep everything local" stops every online speech and AI request, also after a local failure | Tested | `electron/local-only.cjs`, `tests/writing-target.test.ts` |
| No matching evidence means no AI request | Tested | `tests/meeting-notes-ai.test.ts` |
| Share summary leaves out private notes, questions and transcript | Tested | `tests/meeting-notes-export.test.ts` |
| Metrics hold no text, audio, keys, file names or window titles | Tested | diagnostics tests |
| Windows, frames and inputs of every request are checked | Tested | `tests/renderer-security.test.ts`, `tests/mac-copy.test.ts` |

### Accuracy

| Requirement | State | Check |
| --- | --- | --- |
| `n8n` and "an eight", a file path in code mode, "Do not send ₹15,000. Make that ₹1,500" | Tested | `tests/dictation-acceptance.test.ts` |
| Decisions and tasks need a sentence from the meeting; no invented owner or date | Tested with made-up answers | `tests/meeting-notes-ai.test.ts`, `electron/meeting-evidence.cjs` |
| Known line in the first five results for at least 95% of questions | Tested on 1,000 made-up meetings | `tests/passage-index.test.ts` |
| English-only models are not used for other languages | Tested | `tests/dictation-acceptance.test.ts` |
| Speech models: exact revision, size, checksum, trial run, safe removal | Tested, with one real download | `python/test_model_install.py` |
| Fewer manual corrections on real speech, per language | **Not verified** | needs a consented recording set |
| Second decoding of only the uncertain part | **Deferred** | review marks exist; there is no measured benefit yet |

### Easier to use

| Requirement | State | Check |
| --- | --- | --- |
| Home, Meetings, Library, Tools, Settings; practice field; settings search | Tested | `tests/home-dictation.test.tsx`, `tests/ui-navigation.test.tsx` |
| Five-step setup | Tested | `tests/setup-wizard.test.tsx`, `SETUP=1 node tests/screens.e2e.cjs` |
| Light and dark at 100, 125, 150 and 200%, narrow window, high contrast, WCAG A and AA scan, keyboard order on Home | Tested | `tests/screens.e2e.cjs` |
| Screen reader used by a person; five first-time users | **Not verified** | needs people |

Later work that was left out on purpose: folders, recipes, live catch-up, multilingual recaps, separating speakers by voice, calendar, slide capture, external access and other platforms.

### Licences of the parts made by others

| Requirement | State | Check |
| --- | --- | --- |
| No GPL video encoders and no unneeded NVIDIA or Microsoft files in the apps; nothing unknown in the apps or the Windows installer | Tested | `scripts/check-parts.cjs` on each built app and on the installer; `tests/check-parts.test.ts` |
| The Windows installer holds exactly the files that were checked | Tested | Unpacked without running it: all 863 files identical to the checked app |
| Our own audio decoder reads the same sound as the old one | Tested | 29 files in 29 kinds (WAV, MP3, M4A, MP4, MOV, MKV, WebM, OGG, Opus, FLAC, AMR and others): every sample identical |
| LLVM's OpenMP runtime instead of Intel's, with the same speech results | Tested | `scripts/openmp/compare.py` and the section "New OpenMP runtime" below |
| One eSpeak NG copy with known source instead of two | Tested | 3,132 phrases and 2,469 words: British English identical; US English writes one sound differently (`oːɹ`, now `ɔːɹ`) and nothing else. Read-aloud in the packaged app was transcribed back correctly |
| Source code of the exact parts in one file | Tested | `scripts/source/make-source-package.py`; [LICENSING_REVIEW.md](LICENSING_REVIEW.md) says how each source was tied to the shipped file |

## Defects found while testing, and fixed

1. **The clipboard was left empty after a dictation.** Present in 1.3.0. The old unit tests used a clipboard that does not behave like the real one.
2. "Model downloaded and verified" was shown although only the presence of the files was checked.
3. Recovering a meeting right after start-up asked for a model that was already there.
4. White text on the main buttons was too faint (3.2 to 3.9 to 1; now at least 4.6 to 1).
5. A packaged build started with a test profile could change the installed app's start-with-Windows entry.
6. Dictation could type into a password field, where nobody can see it.
7. When another program took the front in the way launchers do, Electron still called Syllorbit's window focused. Dictation could then be typed into a different field than the one it started in. Now the system decides which program is in front.
8. On the meeting page, several fields and buttons had lost their style and were white boxes in the dark theme. `tests/screens.e2e.cjs` now reports any control without a style.
9. With a damaged `settings.json`, or one value the app does not know, Syllorbit ended before showing a window. 1.3.0 does so too.
10. When the Mac build had to make the audio decoder first, Cython and setuptools from that step ended up inside the app. They now stay out, and the parts check stops at such tools.
11. Searching a very large library was slower than needed (typical search 41 ms, now 12 ms, same results).

## Measurements

Computer: Intel i7-12700H, 16 GB memory, NVIDIA RTX 3070 Ti Laptop (not used: the test ran on the processor), Windows 11, plugged in. Speech model: Base. Text: `tests/fixtures/known-speech.wav`, 7.2 seconds, a synthetic voice.

**Same text cases through 1.3.0 and 1.4.0** (`node scripts/bench/offline-compare.cjs`, no AI, 136 cases). No output changed:

| Cases | 1.3.0 | 1.4.0 |
| --- | --- | --- |
| Misheard names, reported by users | 3 of 7 | 3 of 7 |
| Misheard names, unseen | 8 of 11 | 8 of 11 |
| Names that must be left alone | 8 of 8 | 8 of 8 |
| Spoken corrections applied | 65 of 65 | 65 of 65 |
| Sentences that must be left alone | 45 of 45 | 45 of 45 |
| Time per case, median | 0.2 ms | 0.2 ms |

So 1.4 does not recognise words better than 1.3. It uses the same speech engine. What improved is safety, checking and recovery.

**1.4.0 packaged app, only measured for 1.4.0:**

| What | Result |
| --- | --- |
| Speech to text, warm, 7.2-second clip, 20 to 30 runs | median 1.2 to 1.3 s, 95th percentile 1.2 to 1.3 s; in one quiet run median 1.8 s and 2.2 s, cause not found |
| Speech to text, first time after start | 4.6 to 7.0 s |
| Stop to text in another program, 8-second dictation | 2.5 to 3.5 s; first time 7 to 8 s |
| Extra time to hold the clipboard | about 65 ms |
| Audio on disk when the app was ended after about 10 s of recording | 10 s recovered |
| Connections to other computers during the test | none |

The brief's goal of 2 seconds is for a graphics card. That was not measured.

In one of about 60 runs, on a heavily loaded computer, the paragraph break between the two sentences was missing. The words were the same.

## New OpenMP runtime

The speech part shares its work between processor cores with an OpenMP runtime. Intel's was replaced by LLVM's; [LICENSING_REVIEW.md](LICENSING_REVIEW.md) says why and how. The packaged speech worker with the old and with the new runtime got the same recordings, on the computer named above, with the Base model and the same settings:

| Recording | Device | Words and punctuation | Largest move of a word | Before | Now |
| --- | --- | --- | --- | --- | --- |
| 7 seconds, 17 words | processor, 3 starts each | same | 0.00 s | 1.38 s | 1.36 s |
| 48 seconds, ten different sentences, 105 words | processor, 3 starts each | same | 0.00 s | 3.28 s | 3.33 s |
| 7 seconds | NVIDIA card, 4 starts each | same | 0.00 s | 0.20 s | 0.19 s |
| 48 seconds | NVIDIA card, 4 starts each | same | 0.00 s | 0.75 s | 0.75 s |

- The worker inside the final Windows package was compared once more with the earlier one, two starts each on both devices: the same result, 3.20 s and 3.21 s for the 48 seconds on the processor.
- **Intel Mac** (GitHub's macOS 15 computer, 3 starts each, [run 51839357347](https://github.com/harwindersingh2482/syllorbit/actions/runs/51839357347)): same words in both recordings, largest move 0.00 s, 1.70 s before and 1.50 s now, 5.00 s before and 4.90 s now. The normal Mac build repeats this comparison every time and stops if it fails. Apple Silicon has never used OpenMP, so nothing changed there.
- The raw output of the speech model was the same to the last digit in eight starts with each runtime.
- More than 25 starts on the NVIDIA card, some with a busy processor, ended normally.
- Without one setting (`KMP_BLOCKTIME=200`, how long threads stay awake between two pieces of work) the new runtime took about a quarter longer. Intel's runtime uses that value by itself; the speech worker now asks for it.
- For unclear or very repetitive speech the recogniser tries again with some chance in it. There, two starts can differ. That is so with either runtime.
- **Other models.** Tiny and Small (English) also gave the same words at the same times. For the 48 seconds: Tiny on the processor 1.84 s before and 1.78 s now, Small on the processor 6.99 s and 7.29 s, Small on the NVIDIA card 1.48 s and 1.38 s (one or two starts each). The larger models were not compared.

## Commands and results

Run on 25 and 26 December 2026. The tests without a window ran on the final code.

| Command | Result |
| --- | --- |
| `npx vitest run --root .` (in four parts, both copies) | 1,784 passed |
| `node --test tests/updater.node.cjs` | 19 passed |
| `python -m unittest discover -p "test_*.py"` in `python` | 25 passed |
| `npx tsc --noEmit -p .` here and in `macos` | clean |
| `node tests/regression-probe.cjs` (the ten questions of the review) | no gaps |
| `electron tests/clipboard.e2e.cjs` | passed |
| `node tests/packaged.e2e.cjs` | passed; speech to text warm 1.03 s, first time 5.6 s |
| `node tests/settings-recovery.e2e.cjs` | passed, each case with two starts |
| `node tests/paste-target.e2e.cjs` | passed: 3 of 3 arrived once in the right field, clipboard put back; moved to another field and password field: nothing typed, draft kept |
| `node tests/screens.e2e.cjs` (light, dark, 125 to 200% zoom, narrow, high contrast, setup) | no problems found |
| `node tests/meeting-capture.e2e.cjs` (ends the app during a recording) | passed, all sound recovered |

Before the work started: 6 of 1,471 tests failed, and the review's ten questions showed 8 gaps.

Every setting value that 1.3.0 accepts (497 tried) also opens in 1.4.0.

Pictures of the new screens are in [screenshots/1.4](screenshots/1.4).

## Files

| File in `release` | Size | SHA-256 |
| --- | --- | --- |
| `Syllorbit-1.4.0-Setup.exe` (Windows, new installs) | 209,228,377 bytes | `ec217e69409f4f95b2735b32ba17a28880905f3375bb92859a6840b15b490645` |
| `Syllorbit-1.4.0-x64-Setup.exe` (Windows, in-app update) | 209,033,793 bytes | `10ed13a767acfa9e0b772c1c8c80274dc296a5d01ca0ae095fcaa5931089fbbb` |
| `Syllorbit-1.4.0-mac-arm64.dmg` (Apple Silicon) | 257,340,390 bytes | `a0b3ba185a285c5957b7f361f03567996952c37417dc3f52984d269caabce1cd` |
| `Syllorbit-1.4.0-mac-x64.dmg` (Intel) | 275,565,693 bytes | `23e16f88ac9ef1c5c81444baccce70e1614d31cc698239b407445042ee83c3b5` |
| `Syllorbit-1.4.0-source-of-bundled-parts.zip` | 69,655,674 bytes | `1c1722f816bdf86c314b90bffcb474601b8c9ab8994515c55610b5f97b8514ac` |

The Windows files come from commit `960f145`, the Mac files from `481af23`. Between the two only the Mac build script, the parts check and tests changed, nothing that is in the Windows app. The 141 notice and licence files are the same in all three apps, and the notices and source guide in the source package match them.

**Not signed yet.** The in-app update accepts a package only with a proof signed by the project's own release key. `node scripts/update-release.cjs sign` makes the three proofs and `SHA256SUMS.txt`; without them there is no release.

GitHub built the Mac packages ([run 51842541407](https://github.com/harwindersingh2482/syllorbit/actions/runs/51842541407)). On both kinds of Mac the app started and stayed open, the speech part and the key helper started, a good update was installed, and damaged or wrong updates were refused. Compared with the packages of the day before, the only other files are LLVM's OpenMP file in place of Intel's (Intel Mac) and the licence texts that go with it.

## Going from 1.3 to 1.4, and back

**Forward.** The first start converts `meeting-notes.json` once. The original stays next to it as `meeting-notes.before-1.4.json`. Nothing else is converted.

**Back to 1.3.0.**

1. Quit Syllorbit from the tray icon.
2. Open `%APPDATA%\Syllorbit`.
3. Rename `meeting-notes.json` to `meeting-notes.from-1.4.json`, so notes made in 1.4 are kept.
4. Copy `meeting-notes.before-1.4.json` and name the copy `meeting-notes.json`.
5. Install 1.3.0 from the releases page.

This was tried with made-up data and the real 1.3.0 code: all 4 of 4 notes came back identical. Without steps 3 and 4, version 1.3.0 refuses the newer file and leaves it unchanged. Meetings recorded in 1.4 are not visible in 1.3.0.

Notes that an earlier version had already dropped at the 500 limit cannot be brought back.

## Correction: macOS 14, not 12

Earlier guides said macOS 12 or newer. The speech part uses ONNX Runtime 1.32.0 on Apple Silicon and NumPy 2.4.6 on both kinds of Mac in versions made for macOS 14. The public 1.3.0 app was built with the same ones. The app may open on macOS 12 and 13, but speech to text cannot be expected to work there. The guide, the release notes and the website text now say macOS 14.

The small helper for the hold key was compiled only for the build computer's own system, macOS 15. It is now made for macOS 12 and newer. The Mac build stops if any part asks for more than macOS 14.

## Known: a line break can come and go

When someone pauses for about half a second between two sentences, Syllorbit may or may not start a new line there. The recogniser measures the same pause slightly differently from one start of the app to the next (0.46 or 0.56 seconds in the test recording; the limit is 0.495). The recognised words were the same every time. This is not new: it also happened with the earlier audio decoder, in 3 of 14 starts.

## Not verified

- **Mac.** The Mac copy has the same changes, its tests pass on Windows, and GitHub builds and checks the packages on Mac computers. Nobody has used 1.4 by hand on a Mac. The dictation key could not be tried on GitHub's Macs, because a person has to allow keyboard access there.
- A real microphone, Bluetooth, sleep during a recording, and calls of 5 to 120 minutes.
- Pasting into Word, browsers, chat apps, VS Code and windows that run as administrator. The live test uses a small test editor.
- A clean Windows computer. The packaged app was started from its folder; the installer itself was not run here because it would replace the installed app.
- Notes written by a real AI provider. The tests use made-up answers.
- Speed on battery.
- Any Mac other than GitHub's own, which run macOS 15. macOS 14 itself was not tried.

## Open before wide distribution

1. **Licences.** The technical part is done. The owner still has to approve the wording and decide about the older downloads; see "Decisions for the owner" in [LICENSING_REVIEW.md](LICENSING_REVIEW.md).
2. The Windows installer is not code-signed and the Mac app is not notarized.
