# Margin 0.2.0

Margin is a local AI chat app for your Mac. The model runs on your own computer through llama.cpp, and chats, notes and tasks are stored on your disk.

**0.2.0 is the first version that works on its own.** Everything it needs is inside the app: you install nothing, and the first time you open it Margin sets up a model for you.

## What's new

### Zero-setup first run
- **A model chosen for your Mac.** On first start Margin looks at your Mac's memory and free disk space and suggests the largest model that fits. It shows the size before you agree to anything. **Choose another** lists the other models, and **Use a model file I already have** is there if you have one.
- **A download you control.** The model downloads inside the app with **Pause**, **Resume** and **Cancel**, then the chat opens.
- **Clear failure screens.** If the download fails or you run low on disk space, the app says what happened and what you can do.
- **Nothing to install.** `llama-server` and Python now ship inside the app. A `llama-server` or Python you installed yourself is still used first.
- **A summary helper on bigger Macs.** Macs with 20 GB of memory or more also download a small helper model (3.9 GB) that writes chat summaries. Smaller Macs use the chat model for summaries. You can skip the helper.

### Memory
- **"Learn from my chats" runs once a day, when your model is idle** (no chat for 10 minutes), instead of at a fixed time. After updating you approve the job once more.
- **A summary tree for long chats.** Margin builds a tree of summaries, so very long chats keep their older parts reachable. Facts a model adds to memory must come with a quote found in the original text, and each project's notes are read only by chats in that project. (The memory benchmark in the repo was run before the tree existed and does not cover it.)
- The old notes file is read with the hardened reader, and the notes reach a run once.
- The held block of pins is kept in the settings file instead of the browser's storage.
- Counting a long chat now sees the whole branch above the window (Context tab, compact button, summary size).
- The README has a Memory section, and the memory diagrams were redrawn.

### Home, export and polish
- Home asks only for open tasks; finished tasks are no longer read for it.
- The Model activity chart has a date-range picker (up to 30 days).
- The export picker loads its list in pages and counts messages in one request.
- Home's wavy band edge shows in light mode, and toasts appear at the top right of the window.
- A fixed flicker in the Model activity dialog.

### Safer tools
- llama-server's own tools run inside a macOS sandbox profile that allows writes only in temporary folders, devices and the project folders you named. A shell that llama-server serves itself asks before every command.
- Git worktrees of a project are writable by default.

### Docs
- A rewritten README with screenshots, a new [INSTALL guide](docs/INSTALL.md) for people who are not developers, and reworked architecture, security and plans pages.

## Install

Open the downloaded app. It is **unsigned** (no Apple Developer ID), so macOS asks you to click **Open Anyway** once in System Settings > Privacy & Security. The steps, with pictures, are in [docs/INSTALL.md](docs/INSTALL.md).

## Upgrading from 0.1.0

Margin's data folder moves from `~/.llama-ui-lab` to `~/.margin` the first time 0.2.0 starts. Nothing is deleted, and a link is left at the old name so old scripts keep working. The move waits if a Margin store is still running. Your "Learn from my chats" job needs your approval once more.

## Known limits

- **Apple Silicon Macs only.** No Intel, Windows or Linux build.
- **Unsigned and not notarized.** macOS asks you to confirm the first time (see Install).
- **Models are large.** The smallest model is 2.5 GB and larger ones are much bigger; speed and quality depend on your Mac's memory.
- The limits from 0.1.0 still apply: Docker or OrbStack is needed for the code sandbox, the hidden browser, Phoenix and local web search; you create your own Google client; chats and logs are not encrypted; Keychain tokens can be read by other programs running as you. See [docs/SECURITY.md](docs/SECURITY.md).

## Thanks

Margin's chat interface comes from the web UI of [llama.cpp](https://github.com/ggml-org/llama.cpp) (MIT license). Thank you to the llama.cpp and ggml authors, and to everyone who makes open models available. See [NOTICE.md](NOTICE.md).
