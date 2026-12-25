# Syllorbit on a Mac: setup guide

This folder is the macOS version of Syllorbit. This guide has two parts:

1. **For your friends:** how to install the DMG and start dictating.
2. **For you:** how to make the DMG (it has to be made on a Mac, or on GitHub's Macs).

> **Status:** version 1.0.2 for the Mac has the same features and interface as the Windows app: the guided setup, the new pages, backup and restore, and the privacy controls. It is built and smoke-tested on GitHub's Macs. It is not signed by Apple, so the first launch needs the extra step in section 2 below.

---

## Part 1: Install and use (send this part to friends)

### What you need

- A Mac with macOS 14 or newer. The app may open on macOS 12 and 13, but speech to text is not made for them.
- The right DMG for your Mac:
  - **Apple Silicon** (M1, M2, M3, M4): the file ending in `mac-arm64.dmg`
  - **Intel** Mac: the file ending in `mac-x64.dmg`
  - Not sure? Apple menu → **About This Mac**. "Chip: Apple M…" means Apple Silicon.
- About 1 GB of free space, plus the speech model you download.

### 1. Install

1. Double-click the DMG.
2. Drag **Syllorbit** onto the **Applications** folder.
3. Eject the DMG.

### 2. Open it the first time

The app is not signed with a paid Apple certificate, so macOS blocks the first launch. This is expected.

1. Open **Applications** and double-click **Syllorbit**. macOS says it cannot verify the app. Click **Done**.
2. Open **System Settings → Privacy & Security** and scroll down.
3. Next to "Syllorbit was blocked", click **Open Anyway**, then confirm with your password or Touch ID.

If you do not see "Open Anyway", open **Terminal**, paste this and press Return, then open the app again:

```bash
xattr -cr "/Applications/Syllorbit.app"
```

### 3. Allow two permissions

The app asks for these when it first starts. Both are needed.

| Permission | Why | Where to switch it on |
| --- | --- | --- |
| **Microphone** | To hear you while you dictate | Click **Allow** when asked. Later: System Settings → Privacy & Security → Microphone |
| **Accessibility** | To notice the hold-to-talk key and type the text into your apps | System Settings → Privacy & Security → Accessibility → switch on **Syllorbit** |

The hold-to-talk key starts working a few seconds after you switch Accessibility on. If it does not, quit the app (menu bar icon → Quit) and open it again.

### 4. Download a speech model

1. Open Syllorbit and go to **Settings**.
2. Download a Whisper model. **Base** is a good start; **Small** is more accurate and slower.

This is a one-time download. After it, dictation works offline.

### 5. Dictate

1. Click into any text field (Notes, Mail, WhatsApp, a browser).
2. **Hold the Right Option key (⌥, right of the space bar)** and speak.
3. Release the key. Your words are typed in.

Other things to try:

| Do this | What happens |
| --- | --- |
| **Control + Option + Space** | Backup key: press once to start dictating, press again to stop. Works even if the hold key does not |
| **Control + Option + Return** | Backup key for an AI command |
| **Shift + Right Option** | Starts an AI command, for example "make this friendlier" on selected text, or "open YouTube", "volume up", "open Notes" |
| Point at the **floating bar** at the bottom of the screen | Shows its buttons. Select text first, then click the **text button** (lines with a sparkle) to reply, summarise, translate or read aloud |
| Right-click the floating bar | More options, including meeting notes |
| Menu bar icon (top right) | Open the app, pause the shortcut, quit |

Prefer a different key? In **Settings**, change hold-to-talk to "Toggle" and pick your own shortcut (the default is Control + Shift + Space).

AI features (rewrite, reply, summarise) need either [Ollama](https://ollama.com) on the Mac or your own AI provider key in Settings. Plain dictation needs neither.

### If something does not work

| Problem | Fix |
| --- | --- |
| "Syllorbit is damaged and can't be opened" | Run the `xattr -cr` command from step 2 |
| Holding Right Option does nothing | Check Accessibility is switched on (step 3), then quit and reopen the app |
| Text is not typed into the app | Same as above: Accessibility |
| It stopped working **after installing a newer version** | In Accessibility, select Syllorbit, click **−** to remove it, reopen the app and allow it again. This is needed after each update because the app is not signed by Apple |
| No sound is recorded | System Settings → Privacy & Security → Microphone → switch on Syllorbit |
| The DMG will not open the app at all on an Intel Mac | You have the Apple Silicon DMG; get the `x64` one |

### What is different from the Windows version

- The hold key is **Right Option** instead of Caps Lock.
- Speech-to-text runs on the processor. The NVIDIA speed-up pack is Windows only.
- A new version is installed by downloading the new DMG. The one-click "Restart and update" button is Windows only.
- "Play/pause", "next song" and "previous song" voice commands are not available yet.
- "Lock my PC" turns the screen off (it locks if your Mac asks for a password after sleep).
- Meeting notes with the other side's sound, and the browser extension, are untested on Mac.

---

## Part 2: Make the DMG (for you)

A DMG cannot be made on Windows. Apple's tools are needed, so pick one of these.

### Option A: GitHub builds it (no Mac needed)

The recipe is in the repository: `.github/workflows/build-mac.yml` (it builds this `macos` folder).

1. Open the repository on GitHub.
2. On GitHub, open the **Actions** tab → **Build macOS DMG** → **Run workflow**.
3. Wait about 15 to 25 minutes.
4. Open the finished run and download the files under **Artifacts**. Each one is a zip with a DMG inside: one for Apple Silicon, one for Intel.

The Intel build is marked optional. If it fails, the Apple Silicon DMG is still produced.

### Option B: Build on a Mac

Do this once on the Mac:

1. Install Apple's command line tools: `xcode-select --install`
2. Install [Node.js](https://nodejs.org) 22 (the LTS installer).
3. Install [Python](https://www.python.org/downloads/macos/) 3.11.

Then copy this whole folder to the Mac, open **Terminal** in it and run:

```bash
bash scripts/build-mac.sh
```

It takes 10 to 20 minutes the first time. The DMG appears in the `release` folder, named like `Syllorbit-1.0.2-mac-arm64.dmg`. A Mac builds the DMG for its own kind of chip.

To try the app without making a DMG:

```bash
npm install
npm run build:helper
npm run desktop
```

(In this mode the speech worker runs from your own Python: `pip3 install -r python/requirements.txt` first. macOS will ask for Accessibility for **Terminal** or **Electron** instead of Syllorbit.)

### What the build does

| Step | Result |
| --- | --- |
| `scripts/build-mac-helper.sh` | Compiles `native/mac/HarvionyxKeyHelper.swift`: hold key, paste, app in front |
| `scripts/build-mac-worker.sh` | Packs Python and faster-whisper into one folder, so friends need no Python |
| `npm run build` | Builds the app screens |
| `electron-builder` with `electron-builder.mac.yml` | Makes `Syllorbit.app`, signs it "ad hoc", and wraps it in a DMG |

### Removing the "Open Anyway" step

Friends see the warning because the app is not signed and notarised by Apple. Removing it needs an Apple Developer account (99 USD a year). With one, set `identity` in `electron-builder.mac.yml` to your "Developer ID Application" certificate, turn on `hardenedRuntime`, and add notarisation. Until then, the steps in Part 1 work fine.

### Licences to keep in mind when sharing

The app includes `@echogarden/espeak-ng-emscripten` (GPL-3.0) and `@breezystack/lamejs` (LGPL-3.0). If you share the DMG, also make the source available to the people you share it with.
