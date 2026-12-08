# Margin

[![CI](https://github.com/botchway44/margin/actions/workflows/ci.yml/badge.svg)](https://github.com/botchway44/margin/actions/workflows/ci.yml)

Margin is an AI chat app that runs on your Mac. The model runs on your own computer (through llama.cpp). Nothing leaves your Mac unless you ask.

- Your chats, notes and tasks are saved in a database on your disk, not in the browser.
- The model can work in a folder you choose. It can read and edit files and run commands. The app asks you before each kind of action.
- A notebook, a home page with your tasks and activity, and a side panel with a browser the model can use.
- Scheduled jobs (like a cron job, a task that runs on a timer). You approve each one once, in a native Mac dialog.
- An optional Google connector (Gmail, Calendar, Drive, Contacts, Tasks). It is read-only, and you create the Google client yourself.
- Web search and a code sandbox, using optional containers on your Mac.

## Screenshots

| | |
|---|---|
| ![Margin home: recent chats, tasks, a scheduled job and files the assistant made](docs/images/home.png) | ![A chat where the assistant ran a command and explained the error in a rendered answer](docs/images/chat.png) |
| ![The side-panel browser showing example.com next to Home](docs/images/side-panel-browser.png) | ![Settings, Connectors: a demo Google account, read-only](docs/images/connectors.png) |
| ![A scheduled job with its run history and instructions](docs/images/scheduled-job.png) | ![A scheduled run opened as a chat, with the Runs rail on the right](docs/images/scheduled-run.png) |

All screenshots use invented demo content, made by `desktop/scripts/screenshots.mjs`.

## Quick start

**Download a release.** Margin needs llama.cpp, a model file and uv on your Mac. The release is for macOS (Apple Silicon) only, and it is unsigned. Steps: [docs/INSTALL.md](docs/INSTALL.md). Release notes: [RELEASE_NOTES.md](RELEASE_NOTES.md).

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
