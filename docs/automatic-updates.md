# Automatic updates

Syllorbit 1.1.0 and later update themselves on Windows and on Mac (Apple Silicon and Intel). Updates come from the public GitHub releases of this repository. No account, token or paid service is involved.

## What the app does

- It checks for a new version when it starts, every six hours while it runs, and after the computer wakes from a long sleep. **Check for updates** in Settings → Advanced or Settings → About checks at once.
- A check reads `https://api.github.com/repos/harwindersingh2482/syllorbit/releases/latest`. GitHub sees the request like any web request (your IP address and the app name). Nothing else is sent: no recordings, text, settings or identifiers.
- Only a published, stable release with a tag like `v1.2.3` and a higher version than the installed one counts. Drafts, pre-releases, equal and older versions are ignored, so the app never downgrades.
- The app picks the package for its own system: `Syllorbit-VERSION-x64-Setup.exe` on Windows, `Syllorbit-VERSION-mac-arm64.dmg` on Apple Silicon and `Syllorbit-VERSION-mac-x64.dmg` on Intel Macs.
- The package downloads in the background into the app's data folder (`verified-updates`). A download that is cut off continues from where it stopped at the next check. A failed check is tried again after five minutes, then at growing intervals.
- Nothing installs while a recording, a meeting or a transcription is in progress.
- When the download is verified, the app shows a banner and a desktop notification with the release notes. **Restart and update** installs now. Otherwise the update installs when the app is quit (not when its window is closed to the tray).
- Four switches in the same panel turn off automatic checks, background downloads, installing on quit and notifications.

Settings, history, recordings, the dictionary and downloaded speech models are kept in the app's data folder, which an update does not touch.

## How a download is trusted

Every package on a release has a small record next to it, `PACKAGE.json`, with the file name, size, SHA-256 hash and an Ed25519 signature over those three values. The app carries the public key (`electron/update-public.pem`, the same file in `macos/electron`). It refuses a package when the record is not signed by that key, when the name, size or hash differ, or when the file on disk no longer matches just before it is installed. The matching private key is only on the release owner's computer.

This signature is separate from operating-system code signing. Syllorbit has no paid Windows certificate and is not notarized by Apple, so Windows SmartScreen and macOS Gatekeeper still show their usual prompts for a first install.

## Windows

The verified installer runs silently after the app has closed, and the app is started again. If the app was installed for all users, Windows asks for administrator approval. If the installer fails, the previous version is started again and a message explains what happened.

Versions before 1.1.0 update through their older built-in updater, which downloads `Syllorbit-VERSION-Setup.exe`. That file stays on every release for them and for first installs.

## Mac

When Syllorbit is in `/Applications` or in the personal `~/Applications` folder, it replaces itself: the new app is copied next to the old one, its signature, version and identity are checked, and only then are the two swapped. If any step fails, the previous app is put back, the disk image is opened and a message explains how to finish by hand.

In any other place (still on the disk image, in Downloads, or where the folder cannot be changed) the app shows the guided steps instead:

1. Quit Syllorbit.
2. Open the downloaded disk image (**Open installer** or **Show in Finder**).
3. Drag Syllorbit into Applications.
4. Choose Replace.
5. Open Syllorbit again.
6. Check the microphone and Accessibility permissions in System Settings → Privacy & Security.

The Mac app is ad hoc signed, not notarized by Apple. macOS may ask for approval in System Settings → Privacy & Security the first time a new copy opens, and may ask again for the microphone and Accessibility permissions. The updater never changes Gatekeeper or quarantine settings and never asks for an administrator password.

Mac versions before 1.1.0 cannot install updates. Their users install 1.1.0 once by hand from the download page.

## Releasing a version

The release key was created once with `node scripts/update-release.cjs init`. Its private half is in `.syllorbit-signing/release-private.pem` in the release owner's home folder (or wherever `SYLLORBIT_SIGNING_KEY` points). Keep a backup. If it is lost, existing installs cannot be given another automatic update and everyone must install the next version by hand. Never commit it, upload it or paste it anywhere.

1. Set the same new version in `package.json`, `package-lock.json`, `macos/package.json` and `macos/package-lock.json`. Add `release-notes/VERSION.md`. Commit and push.
2. Run `npm test` here and in `macos`.
3. Build Windows on the release computer: `npm run package:windows`. This makes both installers in `release`.
4. Run the **Build macOS DMG** workflow on the same commit. Both jobs must pass. Download the two DMGs into `release`.
5. `node scripts/update-release.cjs sign` writes the three `.json` records and `SHA256SUMS.txt`. `node scripts/update-release.cjs verify` checks them against the key the apps pin.
6. Tag the commit `vVERSION`, push the tag and create a **draft** release with nine files: the two Windows installers, the two DMGs, the three `.json` records, the source package and `SHA256SUMS.txt`. Never publish the apps without the source package; the licences of eSpeak NG and FFmpeg require it. Check the draft, then publish it as the latest release.
7. `node scripts/update-release.cjs published` downloads the public release the way the app does, for all three systems, and verifies it.

Never replace a file on a published release. Ship a higher version instead.

## Tests

- `node --test tests/updater.node.cjs` covers version rules, signatures, tampering, resumed downloads, retries, busy protection, install on quit and the helper scripts.
- `tests/software-update.test.tsx` covers the Software updates panel.
- On the build Macs, `macos/scripts/mac-verify-package.sh` checks each packaged app and DMG, and `macos/scripts/mac-update-test.sh` runs the real update helper against the freshly built DMG: a wrong hash, a damaged image, a wrong version and a wrong location are refused, and a good update is installed and started.
