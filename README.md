# Margin

[![CI](https://github.com/botchway44/margin/actions/workflows/ci.yml/badge.svg)](https://github.com/botchway44/margin/actions/workflows/ci.yml)

Margin is an AI chat app that runs on your Mac. The model runs on your own computer (through llama.cpp). Nothing leaves your Mac unless you ask.

- Your chats, notes and tasks are saved in a database on your disk, not in the browser.
- The model can work in a folder you choose. It can read and edit files and run commands. The app asks you before each kind of action.
- A notebook, a home page with your tasks and activity, and a side panel with a browser the model can use.
- Projects: a name, a folder or two chats together. Open Projects (Cmd+8), make one from any chat's menu, and delete one without losing its chats.
- Scheduled jobs (like a cron job, a task that runs on a timer). You approve each one once, in a native Mac dialog.
- An optional Google connector (Gmail, Calendar, Drive, Contacts, Tasks). It is read-only, and you create the Google client yourself.
- Web search and a code sandbox, using optional containers on your Mac.

## Screenshots

Margin follows your Mac's light or dark setting, and so do these pictures.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/home.png"><img alt="Margin Home: a to-do for you, the Needs you row, three catch-up topics, and sections for your list, scheduled tasks, files, chats and systems" src="docs/images/home-light.png"></picture>

<sub><b>Home.</b> What needs you first (a to-do for you, and urgent updates that stay until you open, finish or postpone them), then a catch-up, then one section each for your list, scheduled tasks, files the assistant made, recent chats and systems. Each section shows a count and opens with the chevron on the right.</sub>

| | |
|---|---|
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/catchup.png"><img alt="Catch up: the Needs you row above three topics the assistant wrote from the latest updates" src="docs/images/catchup-light.png"></picture><br><sub><b>Catch up.</b> Urgent updates under Needs you, then topics written from your scheduled tasks, tasks and files.</sub> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/home-phone.png"><img alt="Home on a phone, 390 pixels wide" src="docs/images/home-phone-light.png"></picture><br><sub><b>On a phone.</b> The same Home, in one column.</sub> |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/scheduled.png"><img alt="Scheduled tasks as one list, with the schedule in plain words" src="docs/images/scheduled-light.png"></picture><br><sub><b>Scheduled.</b> One list. "At 08:52 AM, every day" instead of cron.</sub> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/updates.png"><img alt="Updates: what your scheduled tasks reported, unread first" src="docs/images/updates-light.png"></picture><br><sub><b>Updates.</b> What your scheduled tasks reported, unread first.</sub> |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/systems.png"><img alt="Systems: the model, the store, the sandbox and more, each with a status dot" src="docs/images/systems-light.png"></picture><br><sub><b>Systems.</b> Every part with a status dot, and Start, Stop or Restart.</sub> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/chat.png"><img alt="A chat where the assistant ran a command and explained the error in a rendered answer" src="docs/images/chat-light.png"></picture><br><sub><b>Chat.</b> The assistant ran a command and explained the result.</sub> |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/scheduled-job.png"><img alt="A scheduled job with its run history and instructions" src="docs/images/scheduled-job-light.png"></picture><br><sub><b>A scheduled task.</b> History, instructions, schedule and permissions.</sub> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/scheduled-run.png"><img alt="A scheduled run opened as a chat, with the Runs tab in the side panel" src="docs/images/scheduled-run-light.png"></picture><br><sub><b>A run, as a chat.</b> Open any run and keep talking. Runs tab on the right.</sub> |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/side-panel-browser.png"><img alt="The side-panel browser showing example.com next to Home" src="docs/images/side-panel-browser-light.png"></picture><br><sub><b>Side-panel browser.</b> A page the assistant can use, next to your work.</sub> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/connectors.png"><img alt="Connectors: Google with a demo account, connected" src="docs/images/connectors-light.png"></picture><br><sub><b>Connectors.</b> Google with a demo account, read-only, shown as connected.</sub> |

All screenshots use invented demo content, made by `desktop/scripts/screenshots.mjs` (then shrunk by `desktop/scripts/optimise-images.py`). The script stops with an error if a page does not show what it should, so a picture can not show an error page.

## Quick start

**Download a release.** Margin needs llama.cpp, a model file and uv on your Mac. The release is for macOS (Apple Silicon) only, and it is unsigned, so macOS asks you to click "Open Anyway" once. Steps: [docs/INSTALL.md](docs/INSTALL.md). Release notes: [RELEASE_NOTES.md](RELEASE_NOTES.md).

**Run from source.**

    cd ui/apps/chat && npm ci && npm run build      # once, Node 24
    ./run.sh                                         # then open http://127.0.0.1:8123
    ./desktop.sh                                     # or the Electron app

Your chats are saved in `~/.margin/chats.db`. By default the model can write files and run shell commands. The chat asks you before each tool, until you choose "always allow". More options (`TOOLS=readonly`, `TOOLS=none`, containers): [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Docs

| Doc | What is in it |
|---|---|
| [docs/INSTALL.md](docs/INSTALL.md) | How to install Margin and what it needs |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | The folders (`ui/`, `store/`, `desktop/`) and how they work together |
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | Running from source, tests, importing chats, known limits |
| [docs/SECURITY.md](docs/SECURITY.md) | Where your data is kept, what asks first, privacy, known limits |

More guides (each feature has its own): [docs/README.md](docs/README.md)

Built with the help of Claude Code (Anthropic).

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

Contributing: [CONTRIBUTING.md](CONTRIBUTING.md). Security: [SECURITY.md](SECURITY.md).
