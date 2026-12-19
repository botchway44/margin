# Margin

[![CI](https://github.com/botchway44/margin/actions/workflows/ci.yml/badge.svg)](https://github.com/botchway44/margin/actions/workflows/ci.yml)

Margin is a local-first agent harness for your Mac. It gives you chat, tools, a sandboxed shell and scheduled jobs. It also has a memory that works like a student's notebook: it takes notes as you work, writes short summaries, and reviews them later. A daily Home page shows what needs you. The model runs on your own computer through llama.cpp, and your chats and files stay on your machine by default.

## What you can do

- **Chat with a model that runs on your Mac.** Your chats, notes and tasks are saved in a database on your disk (`~/.margin/chats.db`), not in the browser.
- **Let the model work in a folder you choose.** It can read and edit files and run shell commands. The shell is fenced by a macOS sandbox, and, by default, the app asks before it does things outside the folder (see [Privacy and safety](#privacy-and-safety)).
- **Keep a memory that lasts.** It works like a student's notebook (see [Memory](#memory-a-students-notebook)). Each chat is written down as a searchable notebook. Long chats are folded into short summaries. You can pin facts to keep them in front of the model, and a built-in job can suggest lines for notes about you, which you accept or decline.
- **See what needs you.** Home shows a "Needs you" row (urgent updates that stay until you handle them), a catch-up written from your updates, tasks and files, and your list of work waiting for review.
- **Schedule jobs.** Ask for something on a timer, such as "every weekday at 9, summarise this page". A job does not run until you approve its exact text in a native Mac dialog.
- **Group work in Projects.** A project holds chats and attached folders. Deleting a project keeps its chats.
- **Ask about a selection.** Select words in a file in the side panel and ask about exactly those, with a comment on each. See [docs/ASK.md](docs/ASK.md).
- **Ask about a selection.** Select words, or draw an area or shapes on an image, a web page or a PDF, add a comment, and send it to the model with Add to chat.
- **Draw on a whiteboard.** Each chat can have a Board tab in the side panel: a drawing area you and the assistant both work on. The assistant can read it, add shapes, and ask before it changes yours. See [docs/WHITEBOARD-TEMPLATES.md](docs/WHITEBOARD-TEMPLATES.md).
- **Browse a chat's files.** The Files tab opens the chat's own folder like a small Finder, and **Show in Finder** (desktop app) selects a file or folder there. It never opens or runs anything. See [docs/DESKTOP.md](docs/DESKTOP.md).
- **Use a browser beside the chat.** The model's browser is hidden by default (a browser in a container, signed out, for pages nobody needs to watch). Your own signed-in browser, in the side panel, opens only when it is needed, and Margin asks first ("Use your signed-in browser?"). If that browser is not there, the hidden one does the job and says so. Select words, a block or an area on the page and ask about them with the floating Ask toolbar. Computer control of Mac apps is off by default. See [docs/BROWSER-AND-COMPUTER.md](docs/BROWSER-AND-COMPUTER.md).
- **Connect Google.** Read-only by default; Sheets cells can be changed only after you approve each change in a window on your Mac. Gmail, Calendar, Drive (including every tab of a Google Sheet), Contacts and Tasks, with a Google client you create yourself.
- **Watch the parts.** The Systems page shows the model, the store and the optional services with a status dot and a chart of model activity over a date range you pick.
- **Search the web and run code in a sandbox.** Web search works through a local SearXNG container, a Brave key you save, or DuckDuckGo. Only SearXNG and the code sandbox need a container (OrbStack or Docker).

## Screenshots

Margin follows your Mac's light or dark setting, and so do these pictures.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/home.png"><img alt="Margin Home: a to-do for you, the Needs you row, three catch-up topics, and sections for your list, scheduled tasks, files, chats and systems" src="docs/images/home-light.png"></picture>

<sub><b>Home.</b> What needs you first, then a catch-up, then one section each for your list, scheduled tasks, files the assistant made, recent chats and systems.</sub>

| | |
|---|---|
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/chat.png"><img alt="A chat where the assistant ran a command and explained the error in a rendered answer" src="docs/images/chat-light.png"></picture><br><sub><b>Chat.</b> The assistant ran a command and explained the result.</sub> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/scheduled.png"><img alt="Scheduled tasks as one list, with the schedule in plain words" src="docs/images/scheduled-light.png"></picture><br><sub><b>Scheduled.</b> One list. "At 08:52 AM, every day" instead of cron.</sub> |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/systems.png"><img alt="Systems: the model, the store, the sandbox and more, each with a status dot" src="docs/images/systems-light.png"></picture><br><sub><b>Systems.</b> Every part with a status dot, and Start, Stop or Restart.</sub> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/updates.png"><img alt="Updates: what your scheduled tasks reported, unread first" src="docs/images/updates-light.png"></picture><br><sub><b>Updates.</b> What your scheduled tasks reported, unread first.</sub> |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/board.png"><img alt="The Board tab beside a chat: a four-step plan with arrows and a budget box" src="docs/images/board-light.png"></picture><br><sub><b>Whiteboard.</b> The Board tab of a chat. You and the assistant both draw on it.</sub> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/files.png"><img alt="The Files tab as a folder browser, with the Show in Finder button on one file" src="docs/images/files-light.png"></picture><br><sub><b>Files.</b> The chat's folder like a small Finder, with Show in Finder.</sub> |

**[More screenshots](docs/SCREENSHOTS.md):** Catch up, Home on a phone, a scheduled task, a run as a chat, the side-panel browser, the floating Ask toolbar, Connectors, Settings > This is my own Mac and the signed-in browser card.

All screenshots use invented demo content. They are made by `desktop/scripts/screenshots.mjs`, which stops with an error if a page does not show what it should, so a picture cannot show an error page.

## Memory: a student's notebook

Margin's memory is built like a good student's notebook. A student takes notes while the class runs, writes a short summary of each lesson, and reviews the notes later. When a question comes up, the student looks it up and does not try to hold everything in mind. The model has a small working memory (its context window), so Margin does the same.

[![What Margin remembers and who writes each piece](docs/images/mem-01-layers.png)](docs/images/mem-01-layers.svg)

- **Pins** are short facts kept in front of the model in a chat. You pin by hand, and Margin also pins some as the chat goes.
- **Summaries** fold the old part of a long chat into a short note, and the exact words are kept in a file.
- **The notebook** is every chat written down page by page, so the model can search it for an old detail.
- Everything stays on your Mac, in `~/.margin`, and you can see and change it on the Memory page.

[Read how Margin's memory works](docs/MEMORY.md), including the daily job that learns from your chats, privacy and limits.

## Install and run

**Download a release.** The release is for Macs with Apple silicon (M1 or newer) on macOS 12 or later. It is **unsigned**: there is no Apple Developer ID, so macOS blocks the first open and you click **Open Anyway** once in System Settings. The steps are in [docs/INSTALL.md](docs/INSTALL.md).

**What the current release needs.** Margin 0.2.0 is the current release, and it needs nothing installed: llama-server and Python are inside the app, and your data lives in `~/.margin`. Download `Margin-0.2.0-mac-arm64.dmg` from the [Releases page](https://github.com/botchway44/margin/releases/tag/v0.2.0). It is unsigned and for Apple silicon only. [docs/INSTALL.md](docs/INSTALL.md) has the steps. If you are still on 0.1.0, it needs llama.cpp and uv from Homebrew and your own model file; installing 0.2.0 moves your data from `~/.llama-ui-lab` to `~/.margin`. Release notes: [RELEASE_NOTES.md](RELEASE_NOTES.md).

**You also need a model.** Margin does not ship one, because they are large. The models Margin can suggest are 4.6 GB to 32.9 GB, and it suggests the largest one that fits your Mac's memory. On first run it picks one and downloads it for you, or you can point it at a `.gguf` file you already have. [docs/INSTALL.md](docs/INSTALL.md) describes the screens, and [docs/MODELS.md](docs/MODELS.md) says how to get, switch and delete a model later.

**Run from source** (for developers; needs Node 24, uv and llama.cpp):

    cd ui/apps/chat && npm ci && npm run build      # once
    ./run.sh                                         # then open http://127.0.0.1:8123
    ./desktop.sh                                     # or the Electron app

More options (`TOOLS=readonly`, `TOOLS=none`, containers): [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Privacy and safety

- **Local by default.** The model runs on your Mac. Your chats, notes and files are stored in `~/.margin`, which is not encrypted, so treat that folder as private.
- **What can leave your Mac, and when.**
  - A model download comes from Hugging Face.
  - Google data is fetched only if you connect an account.
  - Tool servers you add in Connectors get what the model sends them, and their favicons are fetched from their sites.
  - If you choose Claude or Codex as the summary writer, or turn on the Claude merge, the chat text being summarized is sent to that service.
  - Web search sends your query to a search service: your local SearXNG if it is running, else Brave if you saved a key, else DuckDuckGo.
  - The browsers reach public sites. Local addresses (localhost, your network) open only when "This is my own Mac" allows it (on by default in this build, Settings > Tools); Margin's own ports and cloud metadata never do.
  - Shell commands and sandbox code can reach the internet.
  - Attaching a HEIC image loads a small converter script from a CDN.
- **The shell is fenced for writes, unless you turn the fence's other blocks off.** The shell tool runs inside a macOS `sandbox-exec` profile. It can write only in the chat's own folder, the folder you opened, folders you set to always allow, and folders you approved for that one command. Reads outside `~/.margin` and the internet stay open. Settings > Tools > This is my own Mac (on by default in this build) lets commands reach local ports, local sockets, start apps and control other apps; with sockets, apps or Apple Events on, a command can start a process outside the sandbox, so the file limits are best-effort then. If the fence cannot run on your Mac, Margin asks before every command, and a command you allow then runs unfenced.
- **The app asks first.** The setting "Approve tool calls" sets how much asks: before each tool, only outside the opened folder (the default for a new install), or never. Scheduled jobs wait for your approval, and computer control asks before using an app.
- **Secrets stay in the Keychain.** Google sign-in tokens and the job-approval key are kept in the macOS Keychain, and the folder summary the model gets skips files that look secret, such as `.env`. The model's read tools and the shell can still read them if asked.
- **Known limits are listed openly.** Reads outside `~/.margin` are not fenced, and other programs running as you can reach the Keychain and the local page token. Read [docs/SECURITY.md](docs/SECURITY.md) for the full list. To report a problem privately: [SECURITY.md](SECURITY.md).

## How it is put together

Three parts run on your Mac: a Svelte chat app (`ui/`), a small Python store that owns the database and the chat features (`store/`), and an Electron desktop shell (`desktop/`). `run.sh` starts the store and llama-server (the llama.cpp program that runs the model) together. The store answers only requests addressed to `127.0.0.1` or `localhost`. The folders, ports and nine diagrams are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Every feature has its own guide, listed in [docs/README.md](docs/README.md).

## Contributing

Run the tests and send a pull request to `main`. [CONTRIBUTING.md](CONTRIBUTING.md) has the short version, [AGENTS.md](AGENTS.md) the rules, and [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) how to run everything from source. Please be kind: [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Credits

Margin is built on open-source work. Thank you to:

- [llama.cpp](https://github.com/ggml-org/llama.cpp) (MIT): the chat UI is a modified copy of its web UI, and its `llama-server` runs the model.
- [Electron](https://www.electronjs.org) (MIT, with Chromium): the desktop app.
- [Svelte](https://svelte.dev) and SvelteKit (MIT), Tailwind CSS (MIT), bits-ui (MIT): the interface.
- [Phosphor](https://phosphoricons.com) (MIT) and [Lucide](https://lucide.dev) (ISC): icons. [Liveline](https://github.com/benjitaylor/liveline) (MIT): charts.
- [SearXNG](https://github.com/searxng/searxng) (AGPL-3.0) for web search and [Arize Phoenix](https://github.com/Arize-ai/phoenix) (Elastic License 2.0) for traces: optional, run as separate Docker containers, not bundled.

Everything else, with licenses and copyright notices: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## License

MIT ([LICENSE](LICENSE)). The chat UI comes from llama.cpp's UI. A copy of it is in `ui/` (see `ui/LICENSE.llama.cpp`). See also [NOTICE.md](NOTICE.md) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
