<div align="center">

<img src="build/icon.png" alt="Syllorbit" width="96" />

# Syllorbit

**Talk instead of type. Private voice dictation and AI meeting notes. This folder is the macOS version.**

> **Mac users start here: [MAC-SETUP-GUIDE.md](MAC-SETUP-GUIDE.md).** It covers installing the DMG, the two permissions, and how to build the DMG. On the Mac the hold-to-talk key is **Right Option (⌥)**, not Caps Lock. The rest of this page was written for the Windows version.

Speech-to-text runs on your own PC with [Whisper](https://github.com/openai/whisper), so your voice never has to leave it.

[**⬇ Download for macOS**](https://github.com/harwindersingh2482/syllorbit/releases/latest) · [Features](#features) · [Build from source](#build-from-source)

![Windows 10/11](https://img.shields.io/badge/Windows-10%20%7C%2011-0078D6?logo=windows)
![Local Whisper](https://img.shields.io/badge/speech--to--text-local%20Whisper-6E40C9)
![Tests](https://img.shields.io/badge/tests-250%20passing-2EA44F)
[![Source licence: MIT](https://img.shields.io/badge/source%20licence-MIT-blue)](LICENSE)

</div>

---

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
| 🎙️ **Hold to talk** | Hold Caps Lock (or any shortcut you set), speak, release. Text is typed into the focused app. |
| ✍️ **Clean text** | Removes filler words, adds punctuation and formatting. Say "meet at 2, actually 3" and only "meet at 3" is kept. |
| 📚 **Learns your words** | A personal dictionary, plus spellings learned when you correct a word. Names on screen help with spelling, and password fields are never read. |
| ⚡ **Shortcuts in any app** | Transform selected text (Alt+Shift+T), undo the AI edit (Alt+Shift+X), paste the last transcript (Alt+Shift+Z), scratchpad (Alt+Shift+N). |
| 😀 **Spoken emoji and snippets** | Say "smiley face" for 😊, or a short phrase that expands into a saved block of text. |
| 🧠 **Choose your model** | Tiny, base, small, medium, distil-large-v3 or large-v3-turbo. Trade speed for accuracy. |
| 🚀 **Graphics card speed-up** | With an NVIDIA card, download the optional GPU pack in Settings and Whisper runs on the card. |
| 🎚️ **Tone per app** | Formal or casual writing style for messaging, email, work and other apps. |
| 🗣️ **PC actions by voice** | In AI command mode, say "open YouTube in Brave", "open Notepad", "play Shape of You", "search for lo-fi music on YouTube", "open the Downloads folder", "volume up" or "lock my PC". "Shut down", "restart" and "sleep" ask you to confirm on the floating bar first. Only a fixed set of actions can run; spoken words are never executed as commands. |
| 🔊 **Read aloud and podcast mode** | Select text, press the AI command shortcut and say **"read this aloud"**, **"explain this as a podcast"** or **"explain this properly as a podcast"**. Podcast mode turns the text into a short conversation between two hosts and plays it in two natural voices. In the browser the same options are in the right-click **Syllorbit** menu. Say **"stop reading"** or click Stop on the floating bar to end it. The voice (Kokoro) runs on your PC: a one-time download of about 330 MB from **Settings**, then it works offline. It speaks English; text in other languages can be explained in English with podcast mode. |
| 🖱️ **Right-click replies in the browser** | A companion extension for Chrome, Brave and Edge (in the `browser-extension` folder). Select a message, right-click, choose **Syllorbit** and pick a reply (yes, decline, ask for details, or your own words), or summarise, translate or rewrite it. The draft appears in a small card you can edit and insert into the reply box. The extension talks only to the app on your PC, using a pairing code from **Settings**. |
| ⚡ **Quick menu in any app** | Select text in any desktop app (WhatsApp, Outlook, Word, a PDF), then point at the floating bar and click its **text button** (no keys needed), or press the quick menu shortcut (**Ctrl+Alt+Space**, or the next free one if another app already uses it; Settings shows which). A small menu opens at the pointer with the same choices as the browser right-click menu: reply, summarise, translate, rewrite, read aloud and podcast. The draft opens in the menu; **Insert** types it where your cursor is. Change or turn off the shortcut in **Settings → Quick menu**. |
| 🌐 **Replies in the message's language** | Replies are written in the language and script of the message (Hindi, Punjabi, or Hindi typed in English letters). Press **In English** on the draft to get the same reply in English. |
| 🗣️ **Hindi and Punjabi voice** | Read aloud speaks Hindi and Punjabi text as well as English, and podcast mode can explain in Hindi or Punjabi: pick **Podcast language** in Settings, or say **"explain this as a podcast in Hindi"**. Punjabi is spoken by the Hindi voices, so it has a Hindi accent. |
| 💾 **Save audio as MP3** | Keep any read-aloud or podcast: click **Save audio** on the browser player card, **Save last audio as MP3** in Settings, or say **"save this podcast"**. Files go to **Music → Syllorbit**. |
| ➕ **Your own menu items** | Add up to 12 actions of your own in **Settings → Quick menu** (for example "Make it formal" or "Translate to Punjabi"). They appear in the quick menu and in the browser right-click menu. |

### Meeting notes
| | |
|---|---|
| 🔴 **Record anything** | Your microphone plus any sound playing on the PC: meetings, podcasts, videos, lectures. Video is never saved. |
| 📝 **Live transcript** | See a rough transcript while you record. The full, accurate one replaces it when you stop. |
| 🗣️ **You / Others** | Lines are labelled by who spoke: your mic or the other side of the call. |
| ✨ **Smart notes** | Jot rough points while you listen; the AI expands them with details from the transcript. |
| 📋 **Templates** | General, 1-on-1, standup, sales call, interview or lecture. |
| ✅ **Tasks and follow-up** | An action-item checklist (task, owner, due date) and a one-click follow-up email draft. |
| ⭐ **Mark moments** | Press Alt+Shift+M during a call to bookmark what just happened. |
| ▶️ **Click to replay** | Click any timestamp to hear that moment again. |
| 🔎 **Ask all meetings** | "What did we decide about pricing?" The answer says which meeting it came from. |
| 📂 **Import files** | Transcribe an existing audio or video file (mp3, wav, m4a, webm, mp4, mov, mkv). |
| 🌍 **Translate** | Translate the notes into 19 languages. |
| 🔔 **Meeting detection** | Get a "Take notes?" prompt when a Zoom, Teams, Google Meet or Webex call starts. |
| 🔒 **Privacy controls** | Delete the audio once the notes are ready, automatically or per note. Export any note as Markdown. |

## Privacy

| What | Where it goes |
|---|---|
| Your voice (dictation and meetings) | Stays on your PC and is transcribed by local Whisper, unless you switch on a cloud speech provider. |
| Transcripts, notes, history | Saved on your PC in your user profile. |
| AI features (smart notes, tasks, rewrite, questions) | With Ollama they stay on your PC. With a cloud provider they are sent **only** to the provider *you* add, and only when that feature runs. |
| Update check | A plain request to this project's GitHub releases. Nothing about you is sent, and you can switch it off. |
| API keys | Encrypted with Windows' own data protection. |
| Meeting detection | Reads only the active window's app name and title, on your PC. |

Please ask everyone for permission before you record a conversation.

## Install

1. Download `Syllorbit-…-Setup.exe` from the [latest release](https://github.com/harwindersingh2482/syllorbit/releases/latest).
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
- [ ] macOS version
- [ ] Android and iOS companion apps
- [ ] Shared team meeting notes

Ideas and bug reports are welcome in [Issues](https://github.com/harwindersingh2482/syllorbit/issues).

## Contributing

Pull requests are welcome. Please run `npm test` and `npx tsc --noEmit -p .` before opening one, and describe what you changed and how you tested it.

## License

The Syllorbit source code in this repository is under the [MIT licence](LICENSE).

The installed app also contains parts made by others, which keep their own licences: for example eSpeak NG (GPL-3.0-or-later), FFmpeg and lamejs (LGPL), and on Intel Macs files from Intel. [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) lists them. The source code of the GPL, LGPL and MPL parts is on the page of each release; [SOURCE_CODE.md](../SOURCE_CODE.md) explains it.

---

<div align="center">

Built by **[Harvionyx](https://github.com/harwindersingh2482)**. Need a version for your team? Open an issue and get in touch.

</div>
