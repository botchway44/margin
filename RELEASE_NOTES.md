# Margin 0.3.0

Local-access switches now start **off** for new installs (the tool settings under Settings > Tools > This is my own Mac), hybrid search is available as an experimental, off-by-default option (Settings > Search), and the docs now state Margin's known limits. See the [README](README.md#known-limits).

**Known limits:** the app is unsigned (first open: **Open Anyway**, see [docs/INSTALL.md](docs/INSTALL.md)), Apple silicon and macOS 12 or later only, no model ships with the app, and upgrading from 0.2.0 is untested.

---

# Margin 0.2.0

Margin is a local AI chat app for your Mac. The model runs on your computer through llama.cpp, and chats, notes and tasks are stored on your disk.

**0.2.0 is the first version that works on its own.** Everything it needs is inside the app, and the first time you open it Margin sets up a model for you.

## What's new

### Zero-setup first run
- **A model chosen for your Mac.** Margin checks memory and free disk and suggests the largest model that fits, showing the size first. **Choose another** lists the rest; **Use a model file I already have** is there too.
- **A download you control** with **Pause**, **Resume** and **Cancel**. Failures and low disk space say what happened and what you can do.
- **Nothing to install.** `llama-server` and Python ship inside the app; a copy you installed yourself is still used first.
- **A summary helper on bigger Macs.** Macs with 20 GB of memory or more also download a small helper model (3.9 GB) for chat summaries; smaller Macs use the chat model. You can skip it.

### Memory
- **"Learn from my chats" runs once a day, when your model is idle** (no chat for 10 minutes), not at a fixed time. After updating you approve the job once more.
- **A summary tree for long chats** keeps older parts reachable. Facts a model adds to memory must come with a quote found in the original text, and each project's notes are read only by chats in that project. (The memory benchmark in the repo ran before the tree existed and does not cover it.)
- The old notes file is read with the hardened reader, and notes reach a run once.
- The held pins block is kept in the settings file, not the browser's storage.
- Counting a long chat sees the whole branch above the window (Context tab, compact button, summary size).
- The README has a Memory section, and the memory diagrams were redrawn.

### Home, export and polish
- Home asks only for open tasks. The Model activity chart has a date-range picker (up to 30 days). The export picker loads in pages. Light-mode band edge and toast position fixed, and a flicker in the Model activity dialog.

### Safer tools
- llama-server's own tools run inside a macOS sandbox profile that allows writes only in temporary folders, devices and the project folders you named. A shell that llama-server serves itself asks before every command.
- Git worktrees of a project are writable by default.

### Docs
- A rewritten README with screenshots, a new [INSTALL guide](docs/INSTALL.md) for non-developers, and reworked architecture, security and plans pages.

## Install

The app is **unsigned** (no Apple Developer ID), so macOS asks you to click **Open Anyway** once in System Settings > Privacy & Security. Steps: [docs/INSTALL.md](docs/INSTALL.md).

## Upgrading from 0.1.0

The data folder moves from `~/.llama-ui-lab` to `~/.margin` the first time 0.2.0 starts. Nothing is deleted, and a link is left at the old name. The move waits if a Margin store is still running. Approve "Learn from my chats" once more.

## Known limits

- **Apple Silicon Macs only.** No Intel, Windows or Linux build.
- **Unsigned and not notarized.**
- **Models are large.** The smallest you can pick is 2.5 GB (4.59 GB is the smallest Margin suggests; sizes in [docs/INSTALL.md](docs/INSTALL.md)); speed and quality depend on your Mac's memory.
- The 0.1.0 limits still apply: Docker or OrbStack is needed for the code sandbox, hidden browser, Phoenix and local web search; you create your own Google client; chats and logs are not encrypted; Keychain tokens can be read by other programs running as you. See [docs/SECURITY.md](docs/SECURITY.md).

## Thanks

Margin's chat interface comes from the web UI of [llama.cpp](https://github.com/ggml-org/llama.cpp) (MIT). Thank you to the llama.cpp and ggml authors, and to everyone who makes open models available. See [NOTICE.md](NOTICE.md).
