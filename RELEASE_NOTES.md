# Margin 0.3.0

Margin is a local AI chat app for your Mac. The model runs on your computer through llama.cpp, and chats, notes and tasks are stored on your disk. This release adds a lot since 0.2.0 (about 180 merged pull requests); the highlights are below.

## What's new since 0.2.0

- **Memory that carries over.** Notes reach a run once and are not repeated, the model's name and path are recorded per message and in compaction summaries, and attachment fences stay stable so the prompt cache holds ([#911](https://github.com/botchway44/margin/pull/911), [#942](https://github.com/botchway44/margin/pull/942), [#979](https://github.com/botchway44/margin/pull/979), [#987](https://github.com/botchway44/margin/pull/987)).
- **Long chats no longer die.** A chat that grew too long used to stop with "This chat is too long"; Margin now learns the token scale from the server's reports and keeps going ([#960](https://github.com/botchway44/margin/pull/960)).
- **Compaction you can steer.** The model has its own `compact_context` tool to free its window, which shows real numbers and refuses when there is room ([#965](https://github.com/botchway44/margin/pull/965), [#994](https://github.com/botchway44/margin/pull/994)). A removed tool result now names the call that made it ([#964](https://github.com/botchway44/margin/pull/964)).
- **Search by meaning (experimental, off by default).** Settings > Search can also find chats by meaning, using a small local model (a 37 MB download). It is not shown to improve answers ([#917](https://github.com/botchway44/margin/pull/917), [#929](https://github.com/botchway44/margin/pull/929)).
- **Projects, folders and files.** A Files view shows a chat's files and its project's, browses one folder at a time, hides package noise and offers Show in Finder, and a project's attached folders and the working folder are listed ([#828](https://github.com/botchway44/margin/pull/828), [#861](https://github.com/botchway44/margin/pull/861), [#864](https://github.com/botchway44/margin/pull/864), [#866](https://github.com/botchway44/margin/pull/866), [#1033](https://github.com/botchway44/margin/pull/1033)).
- **Switch models inside Margin.** A Models screen lists, downloads, deletes and safely switches the chat model, with a rollback if the switch fails ([#656](https://github.com/botchway44/margin/pull/656), [#658](https://github.com/botchway44/margin/pull/658), [#659](https://github.com/botchway44/margin/pull/659), [#661](https://github.com/botchway44/margin/pull/661)).
- **Ask about a selection.** Select text, a region, a PDF page, a Word document or a page in the browser and ask the model about it ([#662](https://github.com/botchway44/margin/pull/662), [#663](https://github.com/botchway44/margin/pull/663), [#664](https://github.com/botchway44/margin/pull/664), [#739](https://github.com/botchway44/margin/pull/739), [#740](https://github.com/botchway44/margin/pull/740)).
- **Tool approval and the sandbox.** Running code in your signed-in browser asks first, with Allow for this chat and Always allow, every agent action passes the dialog guard, and the fenced shell starts in the chat's own folder ([#646](https://github.com/botchway44/margin/pull/646), [#764](https://github.com/botchway44/margin/pull/764), [#812](https://github.com/botchway44/margin/pull/812), [#988](https://github.com/botchway44/margin/pull/988)).
- **A whiteboard and a better browser panel.** A Board tab with a whiteboard the model can read and draw on, downloads in the app browser that the model can read, and a visible cursor when the model drives the live browser ([#821](https://github.com/botchway44/margin/pull/821), [#829](https://github.com/botchway44/margin/pull/829), [#743](https://github.com/botchway44/margin/pull/743), [#790](https://github.com/botchway44/margin/pull/790)).
- **Connected accounts.** Google Sheets tools to read, search and (with your approval) edit, and Reconnect can add services ([#647](https://github.com/botchway44/margin/pull/647), [#649](https://github.com/botchway44/margin/pull/649), [#653](https://github.com/botchway44/margin/pull/653), [#654](https://github.com/botchway44/margin/pull/654)).
- **Terminal.** The `margin` command (build it from source, it is not in the app download) opens the same chats as the app: `margin chat`, `margin chats` and a fenced shell with approvals ([#950](https://github.com/botchway44/margin/pull/950), [#1012](https://github.com/botchway44/margin/pull/1012), [#1015](https://github.com/botchway44/margin/pull/1015), [#1020](https://github.com/botchway44/margin/pull/1020), [#1022](https://github.com/botchway44/margin/pull/1022)). `margin ask` now tells the model the folder it was started in ([#1041](https://github.com/botchway44/margin/pull/1041)).
- **Chat fixes.** Send immediately now sends the queued message in a plain chat ([#1040](https://github.com/botchway44/margin/pull/1040)). Stop and Send immediately no longer hang on a tool that never answers ([#749](https://github.com/botchway44/margin/pull/749)). A race that could lose a reply is fixed ([#908](https://github.com/botchway44/margin/pull/908), [#1014](https://github.com/botchway44/margin/pull/1014)), and an embedding piece the model refuses as too long is cut instead of pausing forever ([#1051](https://github.com/botchway44/margin/pull/1051)).
- **Safer defaults.** The "This is my own Mac" local-access switches start off for new installs ([#1058](https://github.com/botchway44/margin/pull/1058), [#870](https://github.com/botchway44/margin/pull/870)). With the first switch on, the model's fetch tool can read local addresses and ports, Margin's own included ([#1029](https://github.com/botchway44/margin/pull/1029)).

## Install

The app is **unsigned** (no Apple Developer ID), so macOS asks you to click **Open Anyway** once in System Settings > Privacy & Security. Steps: [docs/INSTALL.md](https://github.com/botchway44/margin/blob/main/docs/INSTALL.md).

## Known limits

- Apple silicon (M1 or newer) and macOS 12 or later only.
- No model ships with the app; the first run suggests one and downloads it from Hugging Face.
- Upgrading from 0.2.0 is untested; back up `~/.margin` first if your chats matter to you.
- Margin's data in `~/.margin` is not encrypted, and the shell fence is not a sealed sandbox. More: [Known limits in the README](https://github.com/botchway44/margin#known-limits) and [docs/SECURITY.md](https://github.com/botchway44/margin/blob/main/docs/SECURITY.md).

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
- **Models are large.** The smallest is 2.5 GB; speed and quality depend on your Mac's memory.
- The 0.1.0 limits still apply: Docker or OrbStack is needed for the code sandbox, hidden browser, Phoenix and local web search; you create your own Google client; chats and logs are not encrypted; Keychain tokens can be read by other programs running as you. See [docs/SECURITY.md](docs/SECURITY.md).

## Thanks

Margin's chat interface comes from the web UI of [llama.cpp](https://github.com/ggml-org/llama.cpp) (MIT). Thank you to the llama.cpp and ggml authors, and to everyone who makes open models available. See [NOTICE.md](NOTICE.md).
