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
- **Mark up and annotate.** Draw on an image, a web page or a PDF, or add notes to a text file, then send the result to the model.
- **Use a browser beside the chat.** A side-panel browser the model can use, with a hidden browser in a container for pages nobody needs to watch. Computer control of Mac apps is off by default.
- **Connect Google, read-only.** Gmail, Calendar, Drive, Contacts and Tasks, with a Google client you create yourself.
- **Watch the parts.** The Systems page shows the model, the store and the optional services with a status dot and a chart of model activity over a date range you pick.
- **Search the web and run code in a sandbox.** Web search works through a local SearXNG container, a Brave key you save, or DuckDuckGo. Only SearXNG and the code sandbox need a container (OrbStack or Docker).

## Screenshots

Margin follows your Mac's light or dark setting, and so do these pictures.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/home.png"><img alt="Margin Home: a to-do for you, the Needs you row, three catch-up topics, and sections for your list, scheduled tasks, files, chats and systems" src="docs/images/home-light.png"></picture>

<sub><b>Home.</b> What needs you first (a to-do for you, and urgent updates that stay until you open, finish or postpone them), then a catch-up, then one section each for your list, scheduled tasks, files the assistant made, recent chats and systems. Each section shows a count and opens with the chevron on the right.</sub>

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/catchup.png"><img alt="Catch up: the Needs you row above three topics the assistant wrote from the latest updates" src="docs/images/catchup-light.png"></picture>

<sub><b>Catch up.</b> Urgent updates under Needs you, then topics written from your scheduled tasks, tasks and files.</sub>

<div align="center">

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/home-phone.png"><img alt="Home on a phone, 390 pixels wide" src="docs/images/home-phone-light.png" width="300"></picture>

<sub><b>On a phone.</b> The same Home, in one column.</sub>

</div>

| | |
|---|---|
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/scheduled.png"><img alt="Scheduled tasks as one list, with the schedule in plain words" src="docs/images/scheduled-light.png"></picture><br><sub><b>Scheduled.</b> One list. "At 08:52 AM, every day" instead of cron.</sub> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/updates.png"><img alt="Updates: what your scheduled tasks reported, unread first" src="docs/images/updates-light.png"></picture><br><sub><b>Updates.</b> What your scheduled tasks reported, unread first.</sub> |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/systems.png"><img alt="Systems: the model, the store, the sandbox and more, each with a status dot" src="docs/images/systems-light.png"></picture><br><sub><b>Systems.</b> Every part with a status dot, and Start, Stop or Restart.</sub> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/chat.png"><img alt="A chat where the assistant ran a command and explained the error in a rendered answer" src="docs/images/chat-light.png"></picture><br><sub><b>Chat.</b> The assistant ran a command and explained the result.</sub> |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/scheduled-job.png"><img alt="A scheduled job with its run history and instructions" src="docs/images/scheduled-job-light.png"></picture><br><sub><b>A scheduled task.</b> History, instructions, schedule and permissions.</sub> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/scheduled-run.png"><img alt="A scheduled run opened as a chat, with the Runs tab in the side panel" src="docs/images/scheduled-run-light.png"></picture><br><sub><b>A run, as a chat.</b> Open any run and keep talking. Runs tab on the right.</sub> |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/side-panel-browser.png"><img alt="The side-panel browser showing example.com next to Home" src="docs/images/side-panel-browser-light.png"></picture><br><sub><b>Side-panel browser.</b> A page the assistant can use, next to your work.</sub> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/connectors.png"><img alt="Connectors: Google with a demo account, connected" src="docs/images/connectors-light.png"></picture><br><sub><b>Connectors.</b> Google with a demo account, read-only, shown as connected.</sub> |

All screenshots use invented demo content. They are made by `desktop/scripts/screenshots.mjs`, which stops with an error if a page does not show what it should, so a picture cannot show an error page.

## Memory: a student's notebook

Margin's memory is built like a good student's notebook. A student takes notes while the class runs, writes a short summary of each lesson, and reviews the notes later. When a question comes up, the student looks it up and does not try to hold everything in mind. The model has a small working memory (its context window), so Margin does the same.

[![What Margin remembers and who writes each piece](docs/images/mem-01-layers.png)](docs/images/mem-01-layers.svg)

| The student | In Margin | What it is |
|---|---|---|
| Takes notes as you work | **Pins** | Short facts kept in front of the model in that chat. You pin by hand (select words, press Pin, or type `/pin`). Margin also pins some as the chat goes, with an Undo under the reply. |
| Writes a short summary of each lesson | **Summaries** | When a chat nears full (70% by default), the old part is folded into a short summary, and the exact words are kept in a file. |
| Reviews the notes later | **A daily job, "Learn from my chats"** | Once a day, when the model on your Mac is idle (no chat for 10 minutes; if your Mac was off or asleep it catches up the next time it is idle), it reads the pins and notes of chats you used in the last 14 days and adds lasting facts about you (goals, how you like to work). It skips private chats and chats whose "learn from this chat" switch is off. |
| Looks things up when needed | **The notebook** | Every chat is also written down, page by page, and the model can search it for an old detail. |

- **Where it lives.** On your Mac, in `~/.margin`. Each chat has its own folder for its pins, summaries and notebook. One shared folder holds what Margin learned about you. A prompt reads only that shared folder, the current chat's folder and, for a chat in a project, that project's notes. Another chat's or project's notes are never read.
- **See and change it.** The Memory page shows each chat's pins, which you can edit or remove, and the lines about you, which you can open and remove. Every change the daily job makes keeps the old text and has an Undo.
- **You decide what is added.** A line goes in by itself only if it is your own words from a chat outside a project. Anything else is shown to you to accept or decline. The job is a scheduled job, so it waits for your approval like any other.
- **Privacy.** Automatic pins skip dates of birth, ID, passport, bank and card numbers, passwords and health details. You can still pin them by hand. Pins took the place of per-chat `notes.md` files. Older chats may still have one, and the daily job still reads it. The daily job and the pin observer use only the small model on your Mac, and never send chat text to Claude or Codex. If your summary writer is Claude or Codex, they do not run.
- **Limits.** One chat holds at most 30 pins, 500 characters each and 6,000 in all. Summaries are written by a small local model by default. If you choose Claude or Codex as the writer, the text being summarized leaves your Mac.
- **Not done yet.** Summaries are still written when you hit the limit, so a long chat can pause for it. Writing the summary early in the background is planned, and only its rules exist so far. Search has only been measured on small made-up chats so far (12 planted facts, and a 6-question check on the real model; see [docs/NOTEBOOK.md](docs/NOTEBOOK.md)).

More: [docs/ARCHITECTURE-MEMORY.md](docs/ARCHITECTURE-MEMORY.md) (the map, with six pictures), [docs/NOTEBOOK.md](docs/NOTEBOOK.md), [docs/plans/pins.md](docs/plans/pins.md) and [docs/plans/memory-v2.md](docs/plans/memory-v2.md).

## Install and run

**Download a release.** The release is for Macs with Apple silicon (M1 or newer) on macOS 12 or later. It is **unsigned**: there is no Apple Developer ID, so macOS blocks the first open and you click **Open Anyway** once in System Settings. The steps are in [docs/INSTALL.md](docs/INSTALL.md).

**What the current release needs.** The only published release, 0.1.0, is the first one. It still needs llama.cpp (`brew install llama.cpp`) and uv (`brew install uv`) on your Mac. It finds models in `~/.llama-ui-lab/models` or in LM Studio's `~/.lmstudio/models`. The next release will carry llama-server and Python inside the app and use `~/.margin/models`. [docs/INSTALL.md](docs/INSTALL.md) describes that newer build, so some of its steps do not match 0.1.0. Release notes: [RELEASE_NOTES.md](RELEASE_NOTES.md).

**You also need a model file.** Margin does not ship one, because they are large. The models Margin suggests are 4.6 GB to 32.9 GB (a smaller Qwen3 4B, 2.5 GB, is also listed). Margin suggests a Gemma 4 model for most Macs, and a Qwen4 model for Macs with 64 GB of memory or more. Today you download a `.gguf` file yourself. [docs/INSTALL.md](docs/INSTALL.md) says which model fits your memory and gives the commands. A first run that picks and downloads a model for you is being built. It is not in the app yet.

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
  - The browsers reach public sites only. Private network addresses are refused.
  - Shell commands and sandbox code can reach the internet.
  - Attaching a HEIC image loads a small converter script from a CDN.
- **The shell is fenced for writes.** The shell tool runs inside a macOS `sandbox-exec` profile. It can write only in the chat's own folder, the folder you opened, folders you set to always allow, and folders you approved for that one command. Reads outside `~/.margin` and the internet stay open. If the fence cannot run on your Mac, Margin asks before every command, and a command you allow then runs unfenced.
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
