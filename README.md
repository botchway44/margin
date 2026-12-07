# Margin

Margin is a local AI chat app for your Mac. The model runs on your own computer through llama.cpp; nothing leaves it unless you ask.

- Chats, notes and tasks are kept in a database on your disk, not in the browser.
- The model can work on a folder of yours: read and edit files and run commands, and the app asks before each kind of action.
- A notebook, a home page with tasks and activity, and a side panel with an app browser the model can drive.
- Scheduled jobs (like a cron) that you approve once, in a native dialog.
- Optional read-only Google connector (Gmail, Calendar, Drive, Contacts, Tasks) using a client you create yourself.
- Web search and a code sandbox through optional local containers.

## Screenshots

| | |
|---|---|
| ![Margin home: recent chats, tasks, a scheduled job and files the assistant made](docs/images/home.png) | ![A chat where the assistant ran a command and explained the error in a rendered answer](docs/images/chat.png) |
| ![The side-panel browser showing example.com next to Home](docs/images/side-panel-browser.png) | ![Settings, Connectors: a demo Google account, read-only](docs/images/connectors.png) |
| ![A scheduled job with its run history and instructions](docs/images/scheduled-job.png) | ![A scheduled run opened as a chat, with the Runs rail on the right](docs/images/scheduled-run.png) |

All screenshots use invented demo content, made by `desktop/scripts/screenshots.mjs`.

## Quick start

**Download a release.** Margin needs llama.cpp, a model file and uv on your Mac; the release is macOS (Apple Silicon) only and unsigned. Steps: [docs/INSTALL.md](docs/INSTALL.md). Release notes: [RELEASE_NOTES.md](RELEASE_NOTES.md).

**Run from source.**

    cd ui/apps/chat && npm ci && npm run build      # once, Node 24
    ./run.sh                                         # then open http://127.0.0.1:8123
    ./desktop.sh                                     # or the Electron app

Chats live in `~/.llama-ui-lab/chats.db`. By default the model can write files and run shell commands; the chat asks before each tool until you choose "always allow". More options (`TOOLS=readonly`, `TOOLS=none`, containers): [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Docs

| Doc | What is in it |
|---|---|
| [docs/INSTALL.md](docs/INSTALL.md) | Installing Margin and what it needs |
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | Running from source, tests, importing chats, known limits |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | The folders (`ui/`, `store/`, `desktop/`) and how they talk |
| [docs/DESKTOP.md](docs/DESKTOP.md) | The Electron app and working on a folder |
| [docs/BROWSER-AND-COMPUTER.md](docs/BROWSER-AND-COMPUTER.md) | Hidden and visible browsers, computer control |
| [docs/SCHEDULED-JOBS.md](docs/SCHEDULED-JOBS.md) | Scheduled tasks, approval and safety |
| [docs/HOME-AND-TASKS.md](docs/HOME-AND-TASKS.md) | Home, tasks, activity, the control panel |
| [docs/NOTEBOOK.md](docs/NOTEBOOK.md) | The chat notebook and how well its search works |
| [docs/google-connector.md](docs/google-connector.md) | Connecting Google, read-only |
| [docs/SECURITY.md](docs/SECURITY.md) | What is stored where, approvals, privacy, known limits |
| [docs/UI-CHANGES.md](docs/UI-CHANGES.md) | What we changed in the llama.cpp chat UI |
| [docs/PERFORMANCE.md](docs/PERFORMANCE.md) | Swap and slow-reply measurements |
| [docs/RELEASE.md](docs/RELEASE.md) | Building a release |
| [store/](store/README.md), [desktop/](desktop/README.md), [ui/](ui/README.md) | Notes for each folder |

Built with the help of Claude Code (Anthropic).

## Credits

Margin stands on open-source work, and thanks them:

- [llama.cpp](https://github.com/ggml-org/llama.cpp) (MIT): the chat UI is a modified copy of its web UI, and its `llama-server` runs the model.
- [Electron](https://www.electronjs.org) (MIT, with Chromium): the desktop app.
- [Svelte](https://svelte.dev) and SvelteKit (MIT), Tailwind CSS (MIT), bits-ui (MIT): the interface.
- [Phosphor](https://phosphoricons.com) (MIT) and [Lucide](https://lucide.dev) (ISC): icons. [Liveline](https://github.com/benjitaylor/liveline) (MIT): charts.
- [SearXNG](https://github.com/searxng/searxng) (AGPL-3.0) for web search and [Arize Phoenix](https://github.com/Arize-ai/phoenix) (Elastic License 2.0) for traces: optional, run as separate Docker containers, not bundled.

Everything else, with licenses and copyright notices: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## License

MIT ([LICENSE](LICENSE)). The chat UI is derived from llama.cpp's, a copy of which is in `ui/` (see `ui/LICENSE.llama.cpp`); see [NOTICE.md](NOTICE.md) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
