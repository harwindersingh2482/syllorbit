# Security review: Syllorbit 1.0.0

> Licence points in this older report are out of date. The current state is in [LICENSING_REVIEW.md](LICENSING_REVIEW.md) (1.4.0, 25 December 2026).

> Changes in 1.4.0 (local-only switch, sharing, clipboard, speech model checks) are covered in [release-1.4.md](release-1.4.md).

Scope: the changes made for the rebrand, setup wizard, migration, import, backup and retention work. Method: reading the code and running the automated tests. This is not an external penetration test.

## Findings

| Area | Status | Evidence |
| --- | --- | --- |
| Renderer isolation | Holds | Windows use `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`; the renderer reaches the main process only through the allow-listed preload bridge. `tests/renderer-security.test.ts`, `tests/security-policy.test.ts`. |
| API key storage | Holds, with a caveat | Keys are encrypted with the operating system's credential protection (`safeStorage`) in `electron/provider-vault.cjs` and are never returned to the renderer. Caveat: protection is tied to the signed-in Windows or macOS user. Anything running as that user can ask the OS to decrypt. |
| API keys in backups | Holds | `electron/data-transfer.cjs` never exports or imports credentials. `tests/data-transfer.test.ts`. |
| API keys in logs and diagnostics | Holds | Diagnostic details pass through a sanitiser (`electron/diagnostics-log.cjs`); provider errors are reduced to short codes. |
| Setup wizard provider step | Holds | The key is sent once to the main process, the connection is tested, and a provider whose test fails is removed again. The key is not kept in wizard state or in `onboarding.json`. |
| Import validation | Holds | Size limits (3 MB for text files, 64 MB per backup file, 256 MB total), absolute-path check, schema allow-list, per-category limits, duplicate detection, preview before apply, one-step undo. Unknown categories, custom actions and providers are dropped. Nothing imported is executed or auto-enabled. |
| Wispr Flow import | Not implemented, shown as unavailable | No verified export format was available, so no parser was written. The option is visible but disabled, with the reason. The local Wispr Flow installation was not read. |
| Migration | Holds | Read-only on the earlier folder, staged copy, verification, marker file. `tests/data-migration.test.ts`. |
| External links | Holds | The renderer can only open links from a fixed id list (`website`, `keys-groq`, `keys-nvidia`, `ollama`); it cannot pass a URL. |
| Audio retention | Holds | With "Keep audio recordings" off, dictation audio recorded in this session is deleted after transcription. Imported files, meeting audio and failed dictations are kept. Automatic deletion by age is in `electron/retention.cjs`, `tests/retention.test.ts`. |
| External processing default | Holds | Fresh installs use local recognition, audio retention off, no AI provider. Cloud transcription and AI writing require the user to add a provider. |

## Claims the product must not make

- **Encryption at rest.** History, notes, dictionary and settings are plain JSON files in the user's profile. Only API keys are encrypted. The app says so in Settings, Privacy and Security.
- **Application lock.** There is none. Settings states this, and that an app lock would not be data encryption.
- **Fully offline.** Local dictation works offline once a model is downloaded. Model downloads, the optional update check, optional AI providers and optional cloud transcription use the network.

## Open items

1. Installer and executables are **unsigned**. Windows SmartScreen will warn. Signing needs a certificate, which is outside a zero budget.
2. Third-party licence obligations are unresolved. See `docs/LICENSING_REVIEW.md`. This blocks public distribution.
3. The floating bar's elapsed timer and the wizard's microphone test have been checked in the running app, but the wizard's trial dictation and model download were not exercised end to end in automation (they need speech into a microphone and a large download).
4. No independent review has been done.
