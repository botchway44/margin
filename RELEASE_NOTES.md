# Margin 0.1.0

The first public release of Margin: a local AI chat app for your Mac. The model runs on your own computer through llama.cpp. Chats, notes and tasks are stored on your disk.

Read [docs/INSTALL.md](docs/INSTALL.md) first. **What this release has:** it is **not** a single download that works on its own. It needs llama.cpp, a model file and `uv` on your Mac, and it tells you what is missing when it starts. Models go in `~/.llama-ui-lab/models` (or LM Studio's `~/.lmstudio/models`).

**What this release does not have, and the next one brings:** the runtime inside the app (`llama-server` and Python, nothing to install) and a first-run setup that picks a model for your Mac, shows its size, downloads it with pause, resume and cancel, and opens the chat. Those are built in the repository but are **not** in the 0.1.0 download. Until the next release is published, 0.1.0 does not do them.

## What is in it

### Chat and notes
- Chats are kept in a local database (`~/.llama-ui-lab/chats.db` in this release), so they survive restarts and are yours to export or delete.
- Open a folder (File > Open Folder) and the model can read, search and edit files there and run commands. The app asks before each kind of action until you choose "always allow".
- A notebook for longer work, with memory that carries across chats.
- Long chats can be summarized by a small second model that is loaded only when needed. In this release that model is not downloaded for you: it is used only if its file is already in LM Studio's folder. Otherwise the chat model writes the summaries.
- Import chats exported from the original llama.cpp UI.

### Home and tasks
- A home page with a greeting, recent activity and a list of what needs you: tasks to review, jobs waiting for approval, updates, files the assistant made.
- The assistant keeps its own task list and hands work back for your review; only you can close a task.
- A control panel (Home > Systems) to start, stop and restart the model, the chat store, the sandbox and the optional services, and to change model settings.

### Side panel and browser
- A side panel beside the chat for files, the browser and the notebook.
- A visible browser window the model can drive (tabs, address bar), with its own cookie jar, no downloads, and public sites only. You can take over at any time, for example to sign in or solve a CAPTCHA.
- A hidden browser in a container for reading and scraping pages nobody needs to watch.
- Optional computer control (off by default): the model can open and use Mac apps after you grant the permissions.

### Google connector
- Read-only Gmail, Calendar, Drive, Contacts and Tasks, for several accounts, in chats and in scheduled jobs.
- You create your own Google client; Margin ships none. See [docs/google-connector.md](docs/google-connector.md).

### Scheduled jobs
- Ask the model to do something on a schedule ("every weekday at 9, summarize this page"). A job does not run until you approve its exact text in a native macOS dialog.
- Jobs run while the app's chat store is running, wait their turn behind your own chat, and report only when they notice something or fail, if you choose.

### Search and web tools
- Web search and page fetching for the model, through a local SearXNG container or a search key you provide.
- A code sandbox in a container for running code away from your files.
- Phoenix, an optional trace viewer, to see what the model did.

### Safety
- Tools ask before they run. The sandbox and the browsers reach public sites only; private network addresses are refused.
- Pages and files the model reads are treated as data, never as instructions.
- Secrets (the Google client secret and tokens, the job-approval key) are kept in the macOS Keychain, and files that look like secrets are never read into the model's context.

## Known limits

- **Unsigned.** There is no Apple Developer ID signature or notarization. The first time, macOS blocks it: follow the Open Anyway steps in [docs/INSTALL.md](docs/INSTALL.md) (System Settings > Privacy & Security), or run `xattr -dr com.apple.quarantine /Applications/Margin.app`. (The 0.1.0 download described this as right-click then Open.)
- **macOS on Apple Silicon only.** No Intel, Windows or Linux build. This release was not tested on a clean Mac.
- **Needs llama.cpp and a model.** Install `llama-server` (Homebrew), put a `.gguf` model in `~/.llama-ui-lab/models`, and install `uv`. Speed and quality depend on the model and how much memory your Mac has.
- **Docker is optional but needed for some parts.** The code sandbox, the hidden browser, Phoenix and local web search need OrbStack or Docker.
- **Web search** needs a local SearXNG (started from Home > Systems) or a key; without either, the model has no search.
- **Google:** each person must create their own Google client. While the Google consent screen is in Testing mode, sign-ins expire after about 7 days and need reconnecting. Gmail and Drive read access are restricted scopes, so wide public use would need Google's review.
- **Tokens in the Keychain** can be read by other programs running as the same macOS user. Treat your Mac account as the boundary.
- **Tools are not confined to the opened folder.** If you let the model run shell commands without asking, it can reach anything your user can, and scheduled jobs then rely on trusting it. Keep "ask before tools run" on for the strong guarantee.
- Chats and logs in `~/.llama-ui-lab` are not encrypted.
- Computer control builds a small helper with Xcode's command line tools (`swiftc`) the first time you use it.
- No app icon yet.

## Thanks

Margin's chat interface comes from the web UI of [llama.cpp](https://github.com/ggml-org/llama.cpp) (MIT license). Thank you to the llama.cpp and ggml authors, and to everyone who makes open models available. See [NOTICE.md](NOTICE.md).
