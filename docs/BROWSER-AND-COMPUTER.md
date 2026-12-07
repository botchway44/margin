# Browsers and computer control (the model's hands)

The hidden browser, the visible browser and computer control, and the safety rules for each.

Back to the [README](../README.md) or the [docs index](README.md).

## The three tools

The model can use three things. Each one starts only when needed, and each one is controlled from outside the chat page.

| | Where it runs | What it is for | Code |
|---|---|---|---|
| **Hidden browser** (`browser_*`, `where="background"`) | Chromium in a container next to the sandbox. It uses the same internal network and the same egress proxy (public sites only, private addresses are refused). | Reading pages, scraping, forms, anything nobody needs to watch. | `browser/headless_daemon.py`, `store/src/chatstore/browser.py`, `POST /api/browser/run` |
| **Visible browser** (`browser_*`, `where="app"`) | A native macOS window of the desktop app. It has the system title bar, a frosted background, tabs, an address bar, a ⌘T/⌘W/⌘L/⌘[ menu, a right-click menu and swipe to go back. The Dock icon bounces and you get a notification when it needs you. | Things you should see or join, such as logging in or a CAPTCHA. **Take over** hands the window to you. | `desktop/browser/` |
| **Computer control** (`computer_*`, off by default) | A small Swift helper app, `LlamaComputer`. It holds the macOS Accessibility and Screen Recording permissions. | Opening and using Word, Notes, Finder and similar apps. | `desktop/computer/` |

## How the two browsers work

- They share the tools `browser_open/snapshot/screenshot/click/type/select/press/scroll/back/eval/tabs/close`.
- A tab is named like `bg-1` or `app-2`.
- A snapshot lists everything clickable with a number. The model works from numbers, not from guessed pixels.
- Pages are text from strangers. Every result is marked as data, never as instructions.

## Safety

The visible browser:

- has its own cookie jar (never yours) and no permissions;
- allows no downloads and at most 12 tabs;
- has a 60 second limit per action (a stuck page is closed);
- sends every request through the same egress proxy as the sandbox. The proxy connects to the address it checked, so DNS rebinding and tricks like `::ffff:7f00:1` get nowhere.

The store also refuses any request whose `Host` is not `127.0.0.1` or `localhost`.

Computer control:

- asks you before it uses an app for the first time;
- asks you before every piece of typing (it shows you the text);
- asks you before risky keys and buttons (send, delete, save, quit...);
- never touches Terminal, System Settings, Keychain or password managers;
- cannot type into password fields;
- steps back while you use the mouse or keyboard;
- shows a red border while it is in control;
- stops when you press **⌘⇧Esc**.

The rules are in `desktop/computer/policy.js`. They are applied in the main process, whatever the chat's own tool-approval setting says.

## Set up computer control (once)

1. Turn on "Let the model control this Mac" in Settings.
2. Choose **Computer > Set Up Permissions…**.
3. Switch on `LlamaComputer` under Accessibility and under Screen Recording.

The helper is built by `desktop/computer/helper/build.sh` (it needs Xcode's `swiftc`). It is built into `~/.llama-ui-lab/LlamaComputer.app`. It is rebuilt only when its source changes, because a rebuild makes macOS ask for permission again.

## What is tested, and what is not

Tested:

- The hidden browser filled in and submitted a real public form in a real container.
- The visible browser did the same in the real Electron app.
- The real Qwen model did both, and described a screenshot (`desktop/test/browser-model.mjs`, 9/9).
- Computer control's decisions, socket security and refusals (`desktop/test/computer*.{mjs,js}`).

**Not tested:** clicking, typing and screenshots of real apps. These need macOS permissions that only you can grant, so they have not been run.

Word is driven through its on-screen controls, like any app. There is no Word-specific scripting yet.
