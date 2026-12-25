# Margin

[![CI](https://github.com/botchway44/margin/actions/workflows/ci.yml/badge.svg)](https://github.com/botchway44/margin/actions/workflows/ci.yml)

Margin is a local-first agent harness for your Mac: chat, tools, a sandboxed shell and scheduled jobs. Its memory works like a student's notebook. A daily Home page shows what needs you. The model runs on your computer through llama.cpp, and your chats and files stay on your machine by default.

## What you can do

- **Chat with a local model.** Chats, notes and tasks live in a database on your disk (`~/.margin/chats.db`), not in the browser.
- **Chat from the terminal.** `margin` opens the same chats as the app, in your terminal (`margin chats` picks one to continue). It is **not in the app download**: build it from source (`cd ui/lib/agent-core && npm ci`, then `cd ../harness && npm ci`, then `cd ../../apps/margin-cli && npm ci && npm run build:all`; run `node dist/bin.js`, or link the package so `margin` is on your PATH). `margin chat` needs the Margin app open, because it uses the app's chats and token. Details and safety: [ui/apps/margin-cli](ui/apps/margin-cli/README.md) and [docs/SECURITY.md](docs/SECURITY.md#margin-and-the-real-store).
- **Work in a folder you choose.** The model reads and edits files and runs shell commands. The shell is fenced by a macOS sandbox, and the app asks before acting outside the folder (see [Privacy and safety](#privacy-and-safety)).
- **Keep a memory that lasts.** Pins, summaries and a searchable notebook of every chat (see [Memory](#memory-a-students-notebook)).
- **See what needs you.** Home shows urgent updates, a catch-up, and your work waiting for review.
- **Schedule jobs.** "Every weekday at 9, summarise this page." A job does not run until you approve its exact text in a native Mac dialog.
- **Group work in Projects.** A project holds chats and folders. Deleting it keeps its chats.
- **Ask about a selection.** Select words, or draw an area or shapes on an image, a web page or a PDF, add a comment, and send it to the model with Add to chat: [docs/ASK.md](docs/ASK.md).
- **Draw on a whiteboard** that you and the assistant both edit: [docs/WHITEBOARD-TEMPLATES.md](docs/WHITEBOARD-TEMPLATES.md).
- **Browse a chat's files** in a small Finder, with Show in Finder (desktop app): [docs/DESKTOP.md](docs/DESKTOP.md).
- **Use a browser beside the chat.** The model's own browser is hidden and signed out. Your signed-in browser opens only after Margin asks. If it is not there, the hidden one does the job and says so; the floating Ask toolbar asks about a selection. Computer control of Mac apps is off by default: [docs/BROWSER-AND-COMPUTER.md](docs/BROWSER-AND-COMPUTER.md).
- **Connect Google** (Gmail, Calendar, Drive, Sheets, Contacts, Tasks) with a Google client you create. Read-only by default; each Sheets change needs your approval.
- **Watch the parts** on the Systems page: status dots and a chart of model activity.
- **Search the web and run code in a sandbox.** Search uses local SearXNG, a Brave key, or DuckDuckGo. Only SearXNG and the code sandbox need a container (OrbStack or Docker).

## Screenshots

Pictures follow your Mac's light or dark setting.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/home.png"><img alt="Margin Home: a to-do for you, the Needs you row, three catch-up topics, and sections for your list, scheduled tasks, files, chats and systems" src="docs/images/home-light.png"></picture>

<sub><b>Home.</b> What needs you first, then a catch-up, then your list, scheduled tasks, files, chats and systems.</sub>

| | |
|---|---|
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/chat.png"><img alt="A chat where the assistant ran a command and explained the error in a rendered answer" src="docs/images/chat-light.png"></picture><br><sub><b>Chat.</b> The assistant ran a command and explained the result.</sub> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/scheduled.png"><img alt="Scheduled tasks as one list, with the schedule in plain words" src="docs/images/scheduled-light.png"></picture><br><sub><b>Scheduled.</b> One list. "At 08:52 AM, every day" instead of cron.</sub> |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/systems.png"><img alt="Systems: the model, the store, the sandbox and more, each with a status dot" src="docs/images/systems-light.png"></picture><br><sub><b>Systems.</b> Every part with a status dot, and Start, Stop or Restart.</sub> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/updates.png"><img alt="Updates: what your scheduled tasks reported, unread first" src="docs/images/updates-light.png"></picture><br><sub><b>Updates.</b> What your scheduled tasks reported, unread first.</sub> |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/board.png"><img alt="The Board tab beside a chat: a four-step plan with arrows and a budget box" src="docs/images/board-light.png"></picture><br><sub><b>Whiteboard.</b> The Board tab of a chat. You and the assistant both draw on it.</sub> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/files.png"><img alt="The Files tab as a folder browser, with the Show in Finder button on one file" src="docs/images/files-light.png"></picture><br><sub><b>Files.</b> The chat's folder like a small Finder, with Show in Finder.</sub> |

[More screenshots](docs/SCREENSHOTS.md). All use invented demo content and are made by `desktop/scripts/screenshots.mjs`, which stops with an error if a page does not show what it should.

## Memory: a student's notebook

A student takes notes in class, summarises each lesson and reviews later, instead of holding everything in mind. The model has a small working memory (its context window), so Margin does the same.

[![What Margin remembers and who writes each piece](docs/images/mem-01-layers.png)](docs/images/mem-01-layers.svg)

- **Pins:** short facts kept in front of the model. You pin by hand; Margin pins some too.
- **Summaries:** fold the old part of a long chat into a short note. The exact words stay in a file.
- **The notebook:** every chat written down page by page, searchable.
- Everything is in `~/.margin`, visible and editable on the Memory page.

Details, the daily learning job, privacy and limits: [docs/MEMORY.md](docs/MEMORY.md).

## Install and run

**Download a release.** Macs with Apple silicon (M1 or newer), macOS 12 or later. It is **unsigned** (no Apple Developer ID): macOS blocks the first open, and you click **Open Anyway** once in System Settings. Steps: [docs/INSTALL.md](docs/INSTALL.md).

**See the [latest release](https://github.com/botchway44/margin/releases/latest).** It needs nothing installed: llama-server and Python are inside the app, and data lives in `~/.margin`. Download the `.dmg` (`Margin-<version>-mac-arm64.dmg`) from it. Installing over 0.1.0 moves your data from `~/.llama-ui-lab` to `~/.margin` (0.1.0 needed llama.cpp and uv from Homebrew). See [RELEASE_NOTES.md](RELEASE_NOTES.md).

**You also need a model.** Margin ships none. <!-- Sizes come from store/src/chatstore/model_catalog.json: suggested models 4.59 GB, shown as 4.6 GB on the first-run screen (Gemma 4 E4B) to 32.9 GB (Qwen4 35B A3B); 'Choose another' also lists Qwen3 4B at 2.5 GB. INSTALL.md and RELEASE_NOTES.md must agree. -->
Suggested models are about 4.6 GB to 32.9 GB (the smallest model you can pick, under **Choose another**, is 2.5 GB), and it suggests the largest that fits your Mac's memory. On first run it downloads one for you, or you can point it at a `.gguf` file. See [docs/INSTALL.md](docs/INSTALL.md) and [docs/MODELS.md](docs/MODELS.md).

**Run from source** (needs Node 24, uv and llama.cpp):

    cd ui/apps/chat && npm ci && npm run build      # once
    ./run.sh                                         # then open http://127.0.0.1:8123
    ./desktop.sh                                     # or the Electron app

More options (`TOOLS=readonly`, `TOOLS=none`, containers): [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Known limits

- **The app is unsigned.** macOS blocks the first open. Double-click Margin, click **Done** (macOS 12 to 14 show **OK** or **Cancel** instead), then open System Settings > Privacy & Security, click **Open Anyway** next to "Margin was blocked to protect your Mac", and confirm once. The **Open Anyway** button shows for about an hour after the blocked attempt (on macOS 12: System Preferences > Security & Privacy > General). Steps with pictures: [docs/INSTALL.md](docs/INSTALL.md#3-open-it-the-first-time-macos-will-stop-you-once).
- **Apple silicon (M1 or newer) and macOS 12 or later only.** There is no Intel build.
- **No model ships with the app.** On first run it suggests one that fits your Mac and downloads it from Hugging Face.
- **Upgrading from 0.2.0 is untested.** Back up `~/.margin` first if your chats matter to you.
- **The model's fetch tool can read Margin's own local ports** once you turn on the first local-access switch (Settings > Tools > This is my own Mac) ([#1029](https://github.com/botchway44/margin/pull/1029)). These switches start **off** for new installs and for upgrades that never changed them ([#1058](https://github.com/botchway44/margin/pull/1058)). See [docs/SECURITY.md](docs/SECURITY.md).

## Privacy and safety

- **Local by default.** Data is in `~/.margin`, which is not encrypted: treat it as private.
- **What can leave your Mac.**
  - Model downloads come from Hugging Face.
  - Google data is fetched only if you connect an account.
  - Tool servers you add in Connectors get what the model sends them; their favicons are fetched from their sites.
  - If you choose Claude or Codex as summary writer, or turn on the Claude merge, the summarized chat text goes to that service.
  - Web search sends your query to local SearXNG if running, else Brave if you saved a key, else DuckDuckGo.
  - The browsers reach public sites. Local addresses open only when "This is my own Mac" allows it (off by default, Settings > Tools); Margin's own ports and cloud metadata never do.
  - Shell commands and sandbox code can reach the internet.
  - A HEIC image loads a small converter script from a CDN.
- **The shell is fenced for writes, unless you turn the fence's other blocks off.** It runs in a macOS `sandbox-exec` profile and can write only in the chat's folder, the folder you opened, folders you always allow, and folders you approved for that one command. Reads outside `~/.margin` and the internet stay open. "This is my own Mac" (off by default; you turn each switch on in Settings > Tools) lets commands reach local ports and sockets, start apps and control other apps; with sockets, apps or Apple Events on, a command can start a process outside the sandbox, so the file limits are best-effort. If the fence cannot run, Margin asks before every command, and an allowed command runs unfenced.
- **The app asks first.** "Approve tool calls" is set to before each tool, only outside the opened folder (default for new installs), or never. Scheduled jobs wait for approval, and computer control asks before using an app.
- **Secrets stay in the Keychain** (Google tokens, the job-approval key). The folder summary the model gets skips files that look secret, such as `.env`, but the read tools and shell can still read them if asked.
- **Known limits.** Reads outside `~/.margin` are not fenced, and other programs running as you can reach the Keychain and the local page token. Full list: [docs/SECURITY.md](docs/SECURITY.md). Private reports: [SECURITY.md](SECURITY.md).

## How it is put together

Three parts run on your Mac: a Svelte chat app (`ui/`), a Python store that owns the database and chat features (`store/`), and an Electron shell (`desktop/`). `run.sh` starts the store and llama-server together. The store answers only requests addressed to `127.0.0.1` or `localhost`. Folders, ports and diagrams: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Feature guides: [docs/README.md](docs/README.md).

## Contributing

Run the tests and send a pull request to `main`. See [CONTRIBUTING.md](CONTRIBUTING.md), [AGENTS.md](AGENTS.md) and [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md). Please be kind: [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Credits

Built on open-source work:

- [llama.cpp](https://github.com/ggml-org/llama.cpp) (MIT): the chat UI is a modified copy of its web UI, and `llama-server` runs the model.
- [Electron](https://www.electronjs.org) (MIT, with Chromium); [Svelte](https://svelte.dev) and SvelteKit, Tailwind CSS, bits-ui (MIT).
- [Phosphor](https://phosphoricons.com) (MIT) and [Lucide](https://lucide.dev) (ISC) icons; [Liveline](https://github.com/benjitaylor/liveline) (MIT) charts.
- [SearXNG](https://github.com/searxng/searxng) (AGPL-3.0) and [Arize Phoenix](https://github.com/Arize-ai/phoenix) (Elastic License 2.0): optional, separate Docker containers, not bundled.

All licenses and notices: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## License

MIT ([LICENSE](LICENSE)). The chat UI comes from llama.cpp's UI; a copy is in `ui/` (see `ui/LICENSE.llama.cpp`). See also [NOTICE.md](NOTICE.md).
