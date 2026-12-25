<div align="center">

<img src="build/icon.png" alt="Syllorbit" width="96" />

# Syllorbit

by Harvionyx · *Your voice, in motion.* · pronounced “Sil-or-bit”

**Talk instead of type. Private voice dictation and AI meeting notes for Windows and macOS.**

Speech-to-text runs on your own PC with [Whisper](https://github.com/openai/whisper), so your voice never has to leave it.

[**⬇ Download for Windows**](https://github.com/harwindersingh2482/syllorbit/releases/latest) · [**⬇ Download for macOS**](https://github.com/harwindersingh2482/syllorbit/releases/latest) · [Features](#features) · [Build from source](#build-from-source)

![Windows 10/11](https://img.shields.io/badge/Windows-10%20%7C%2011-0078D6?logo=windows)
![macOS](https://img.shields.io/badge/macOS-12%2B-555555?logo=apple)
![Local Whisper](https://img.shields.io/badge/speech--to--text-local%20Whisper-1F55E0)
[![Source licence: MIT](https://img.shields.io/badge/source%20licence-MIT-blue)](LICENSE)

</div>

> **Syllorbit was previously called Harvionyx Flow.** Upgrading keeps your history, dictionary, snippets, settings and models. See [docs/REBRAND_NOTES.md](docs/REBRAND_NOTES.md).

---

> **On a Mac?** Get the DMG from the [macOS release](https://github.com/harwindersingh2482/syllorbit/releases/latest) (Apple Silicon or Intel, macOS 14 or newer) and follow the [Mac setup guide](macos/MAC-SETUP-GUIDE.md). The Mac version lives in the [`macos`](macos) folder.

## Why Syllorbit

- **Private by default.** Dictation and meeting transcripts are made on your PC by local Whisper. Nothing is uploaded unless you choose a cloud provider.
- **Works in any app.** Hold your shortcut, speak, let go. The text appears wherever your cursor is: Gmail, Word, Slack, VS Code, WhatsApp Web.
- **Meetings become notes, tasks and emails.** Record a Zoom, Teams or Meet call and get a transcript, notes built on your own thoughts, a task list and a follow-up email.
- **Speaks your language.** About 100 Whisper languages, including Punjabi, Hindi and Urdu, and mixed-language speech.
- **Free and open source.** The optional AI features run on your own PC with [Ollama](https://ollama.com), or with your own AI provider key. There is no subscription.

## Features

### Dictation
| | |
|---|---|
| 🎙️ **Hold to talk** | Hold Caps Lock (or a shortcut or mouse button you set), speak, release. Text is typed into the focused app. |
| ✍️ **Clean text** | Removes filler words, adds punctuation and formatting. Say "meet at 2, actually 3" and only "meet at 3" is kept. |
| 📚 **Learns your words** | A personal dictionary, plus spellings learned when you correct a word. Names on screen help with spelling, never leave your PC as part of a speech request, and password fields are never read. |
| ⚡ **Shortcuts in any app** | Transform selected text (Alt+Shift+T), undo the AI edit (Alt+Shift+X), paste the last transcript (Alt+Shift+Z), scratchpad (Alt+Shift+N). |
| 😀 **Spoken emoji and snippets** | Say "smiley face" for 😊, or a short phrase that expands into a saved block of text. |
| 🧠 **Choose your model** | Tiny, base, small, medium, distil-large-v3 or large-v3-turbo. Trade speed for accuracy. |
| 🚀 **Graphics card speed-up** | With an NVIDIA card, download the optional GPU pack in Settings and Whisper runs on the card. |
| 🎚️ **Tone per app** | Formal or casual writing style for messaging, email, work and other apps. |
| 🗣️ **PC actions by voice** | In AI command mode, say "open YouTube in Brave", "open Notepad", "play Shape of You", "search for lo-fi music on YouTube", "open the Downloads folder", "volume up" or "lock my PC". "Shut down", "restart" and "sleep" ask you to confirm on the floating bar first. Only a fixed set of actions can run; spoken words are never executed as commands. |
| 🔊 **Windows Read Aloud** | Select text and say **“read this aloud”**. Natural reading skips decoration, reads link labels and switches voices for English, Hindi and Punjabi scripts. Say **“read this exactly”** to hear common punctuation. The local voice needs a one-time download of about 330 MB. |
| 🎧 **Playback** | In Settings → Read Aloud, follow the current passage, pause, resume, skip, restart, change speed or add pronunciations. Changing speed repeats the current passage. Select up to 20,000 characters per request. |
| 💬 **Windows AI conversation** | Questions can be answered on screen with speech turned off. Try **“repeat that”**, **“copy that”**, **“insert that here”** or **“start over”**. The last answer is available in Read Aloud settings. Recent conversation context expires after three minutes of inactivity. Relevant context and selected text can go to the configured AI provider. |
| 🧭 **Windows response choices** | Flow uses your selected AI provider to interpret requests and plan up to four related text tasks. Try “Explain this email, then draft a friendly reply saying Tuesday works.” Questions normally get a spoken answer when voice is available. Drafts go into a verified editable field or stay in preview. Edits require the original selection to match. Flow does not send messages. |
| ⚙️ **Personal preferences** | In Settings → Read Aloud, choose whether to speak, preview or ask, and describe your preferred tone and format. Optional learning remembers explicit speech or display choices by application category. Review or clear those choices there. Personal instructions and relevant context go to your selected provider. Window identifiers stay local. |
| 🎙️ **Optional follow-ups** | Enable automatic listening in Read Aloud settings to reopen the microphone after spoken answers and clarification questions. Press Esc to cancel. An unanswered turn closes after ten seconds. Start a manual command to capture a new selection. |
| 📖 **Explanations and podcasts** | Say **“explain this aloud”** for one speaker or **“explain this as a podcast”** for two hosts. Both use your configured AI provider. Choose Ollama for local processing. |
| 🖱️ **Right-click replies in the browser** | A companion extension for Chrome, Brave and Edge (in the `browser-extension` folder). Select a message, right-click, choose **Syllorbit** and pick a reply (yes, decline, ask for details, or your own words), or summarise, translate or rewrite it. The draft appears in a small card you can edit and insert into the reply box. The extension talks only to the app on your PC, using a pairing code from **Settings**. |
| ⚡ **Quick menu in any app** | Select text in any desktop app (WhatsApp, Outlook, Word, a PDF), then point at the floating bar and click its **text button** (no keys needed), or press the quick menu shortcut (**Ctrl+Alt+Space**, or the next free one if another app already uses it; Settings shows which). A small menu opens at the pointer with the same choices as the browser right-click menu: reply, summarise, translate, rewrite, read aloud and podcast. The draft opens in the menu; **Insert** types it where your cursor is. Change or turn off the shortcut in **Settings → Quick menu**. |
| 🌐 **Replies in the message's language** | Replies are written in the language and script of the message (Hindi, Punjabi, or Hindi typed in English letters). Press **In English** on the draft to get the same reply in English. |
| 🗣️ **Hindi and Punjabi voice** | Read aloud speaks Hindi and Punjabi text as well as English, and podcast mode can explain in Hindi or Punjabi: pick **Podcast language** in Settings, or say **"explain this as a podcast in Hindi"**. Punjabi is spoken by the Hindi voices, so it has a Hindi accent. |
| 💾 **Save audio as MP3** | Keep any read-aloud or podcast: click **Save audio** on the browser player card, **Save last audio as MP3** in Settings, or say **"save this podcast"**. Files go to **Music → Syllorbit**. |
| ➕ **Your own menu items** | Add up to 12 actions of your own in **Settings → Quick menu** (for example "Make it formal" or "Translate to Punjabi"). They appear in the quick menu and in the browser right-click menu. |

### Meeting notes
| | |
|---|---|
| 🔴 **Record anything** | Your microphone and, when you choose it, the sound playing on the PC: meetings, podcasts, videos, lectures. Video is never saved. |
| 🛟 **Survives a crash** | Audio is saved every few seconds while you record. After a crash, Syllorbit offers to recover the recording. |
| 🧾 **Notes you can check** | Decisions, tasks and open questions link to the sentence they came from and play it. What the transcript does not support is left out. |
| 📝 **Live transcript** | See a rough transcript while you record. The full, accurate one replaces it when you stop. |
| 🗣️ **You / Others** | Lines are labelled by who spoke: your mic or the other side of the call. |
| ✨ **Smart notes** | Jot rough points while you listen; the AI expands them with details from the transcript. |
| 📋 **Templates** | General, 1-on-1, standup, sales call, interview or lecture. |
| ✅ **Tasks and follow-up** | An action-item checklist (task, owner, due date) and a one-click follow-up email draft. |
| ⭐ **Mark moments** | Press Alt+Shift+M during a call to bookmark what just happened. |
| ▶️ **Click to replay** | Click any timestamp to hear that moment again. |
| 🔎 **Ask all meetings** | "What did we decide about pricing?" The answer links to the moments it came from. If nothing matches, nothing is sent to an AI. |
| 📂 **Import files** | Transcribe an existing audio or video file (mp3, wav, m4a, webm, mp4, mov, mkv). |
| 🌍 **Translate** | Translate the notes into 19 languages. |
| 🔔 **Meeting detection** | Get a "Take notes?" prompt when a Zoom, Teams, Google Meet or Webex call starts. |
| 🔒 **Privacy controls** | Choose when meeting audio is deleted. **Share summary** leaves out your own notes and the transcript unless you tick them; **Full archive** keeps everything. |

## Privacy

| What | Where it goes |
|---|---|
| Your voice (dictation and meetings) | Stays on your PC and is transcribed by local Whisper, unless you switch on a cloud speech provider. |
| Transcripts, notes, history | Saved on your PC in your user profile. |
| AI features (smart notes, tasks, rewrite, questions) | With Ollama they stay on your PC. With a cloud provider they are sent **only** to the provider *you* add, and only when that feature runs. |
| Update check | A plain request to this project's GitHub releases. Nothing about you is sent, and you can switch it off. |
| API keys | Encrypted with Windows' own data protection. |
| **Keep everything local** | One switch in Settings that stops every online speech and AI service. Nothing falls back to an online service when a local step fails. |
| Meeting detection | Reads only the active window's app name and title, on your PC. |

Please ask everyone for permission before you record a conversation.

## Install

1. Download `Syllorbit-…-x64-Setup.exe` from the [latest release](https://github.com/harwindersingh2482/syllorbit/releases/latest).
2. Run it. The installer isn't code-signed yet, so Windows SmartScreen may show **"Windows protected your PC"**. Click **More info → Run anyway**.
3. Open Syllorbit, download a Whisper model in **Settings** (**Base** is a good start), and hold Caps Lock to dictate.
4. Optional: for free AI on your own PC, install [Ollama](https://ollama.com), run `ollama pull llama3.2`, then choose **Ollama** under **Settings → AI providers**.

**Needs:** Windows 10 or 11 (64-bit) and a microphone. About 1 GB of free disk space, plus the size of the models you download.

## Build from source

You'll need [Node.js](https://nodejs.org) 20+, [Python](https://www.python.org) 3.11 and the .NET Framework C# compiler that ships with Windows (`csc.exe`).

```powershell
git clone https://github.com/harwindersingh2482/syllorbit.git
cd syllorbit
npm install
pip install -r python/requirements.txt
npm run desktop          # build and launch the app
```

| Command | What it does |
|---|---|
| `npm run desktop:dev` | Run with hot reload |
| `npm test` | Run the test suite (Vitest) |
| `npm run build` | Type-check and build the interface |
| `npm run build:python-worker` | Bundle the Whisper worker with PyInstaller |
| `npm run package:windows` | Build the Windows installer into `release/` |

### How it's built

- **Electron 40, React 19, TypeScript, Vite.** The renderer is sandboxed, and every IPC call is checked and validated.
- **[faster-whisper](https://github.com/SYSTRAN/faster-whisper)** in a bundled Python worker for local speech-to-text.
- **Small C# helpers** for the global keyboard hook, Caps Lock hold, audio ducking and reading the focused text field.
- **Ollama or any OpenAI-compatible AI provider** for the optional AI features.

```
electron/   main process: dictation pipeline, meeting notes, stores, security
src/        React interface
python/     Whisper transcription worker
native/     C# Windows helpers
scripts/    build and packaging scripts
tests/      Vitest tests
```

## Roadmap

- [ ] Code-signed installer
- [x] macOS version
- [ ] Android and iOS companion apps
- [ ] Shared team meeting notes

Ideas and bug reports are welcome in [Issues](https://github.com/harwindersingh2482/syllorbit/issues).

## Contributing

Pull requests are welcome. Please run `npm test` and `npx tsc --noEmit -p .` before opening one, and describe what you changed and how you tested it.

## License

The Syllorbit source code in this repository is under the [MIT licence](LICENSE).

The installed app also contains parts made by others, which keep their own licences: for example eSpeak NG (GPL-3.0-or-later), FFmpeg and lamejs (LGPL), and files from Intel and NVIDIA. [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) lists them, with the texts in [licenses/](licenses). The source code of the GPL, LGPL and MPL parts is on the page of each release; [SOURCE_CODE.md](SOURCE_CODE.md) explains it. [docs/LICENSING_REVIEW.md](docs/LICENSING_REVIEW.md) records how this was checked.

---

<div align="center">

Built by **[Harvionyx](https://github.com/harwindersingh2482)**. Need a version for your team? Open an issue and get in touch.

</div>
