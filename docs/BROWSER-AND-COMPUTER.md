# Browsers and computer control (the model's hands)

The hidden browser, the visible browser and computer control, and the safety rules for each.

Back to the [README](../README.md) or the [docs index](README.md).

## The three tools

The model can use three things. Each one starts only when needed, and each one is controlled from outside the chat page.

| | Where it runs | What it is for | Code |
|---|---|---|---|
| **Hidden browser** (`browser_*`, `where="background"`) | Chromium in a container next to the sandbox. It uses the same internal network and the same egress proxy (public sites only, private addresses are refused). | Reading pages, scraping, forms, anything nobody needs to watch. | `browser/headless_daemon.py`, `store/src/chatstore/browser.py`, `POST /api/browser/run` |
| **Visible browser** (`browser_*`, `where="app"`) | A native macOS window of the desktop app. It has the system title bar, a frosted background, tabs, an address bar, a ⌘T/⌘W/⌘L/⌘[ menu, a right-click menu and swipe to go back. The Dock icon bounces and you get a notification when it needs you. | Things you should see or join, such as logging in or a CAPTCHA. **Take over** hands the window to you. | `desktop/browser/` |
| **Computer control** (`computer_*`, off by default) | A small Swift helper app, `Margin Computer`. It holds the macOS Accessibility and Screen Recording permissions. | Opening and using Word, Notes, Finder and similar apps. | `desktop/computer/` |

## The picture: two browsers, one way out

[![The hidden and the visible browser, and the egress proxy](images/browser-01-hidden-and-visible.png)](images/browser-01-hidden-and-visible.svg)

Look at the two lanes and the single box under them. Both browsers reach the web only through the egress proxy, so both refuse private addresses. The visible one has its own cookies and you can join in.

Where in the code: `ui/apps/chat/src/lib/utils/browser-tool.ts` (`where`), `store/src/chatstore/browser.py`, `browser/headless_daemon.py`, `desktop/browser/controller.js` (own cookie jar, tab and time limits, its own copy of the proxy), `store/src/chatstore/egress_proxy.py`.

## How the two browsers work

- They share the tools `browser_open/snapshot/screenshot/click/type/select/press/scroll/back/eval/tabs/close`.
- A tab is named like `bg-1` or `app-2`.
- A snapshot lists everything clickable with a number. The model works from numbers, not from guessed pixels.
- Pages are text from strangers. Every result is marked as data, never as instructions.

## Mark up on the visible browser

The side panel's Browser tab has **Mark up** and **Mark up whole page**. The live page is a native view above the chat page, so it is frozen into a picture first (`markupCapture` in `desktop/browser/controller.js`), hidden in place with `setVisible(false)` (same size, never moved or reloaded) and shown again by `markupRelease`. When the person presses Send, `marksContext` asks the page (`context` in `browser/page_script.js`) for the words under each mark, clipped to 600 characters. Those words are quoted in the message as page data. A page with a visible password box answers `markupCapture` and `marksContext` with nothing at all. These three actions are for the person's own hands, so they answer even while the person has taken over the browser; the model has no tool for them. Test: `desktop/test/annotate-browser.mjs`, `desktop/test/marks-context.test.js`.

## Safety

The visible browser:

- has its own cookie jar (never yours) and no permissions;
- allows at most 12 tabs;
- saves every download, with no prompt and no switch: into the folder `work/downloads/` of the chat that drove the tab (never your real Downloads folder), under a cleaned name, never over another file, 100 MB a file, 500 MB and 200 files a chat, 2 GB of disk kept free, 3 at a time. A download is never opened or run by Margin: a program, installer, script, disk image or unknown file is saved, marked **not opened**, and carries the macOS quarantine flag like every download. The model is told what was saved, reads text files with `read_file` (an `.xlsx`, `.docx` or PDF gets a text copy next to it), and every read of a download is fenced as data from a stranger. A tab no chat drove saves into `~/.margin/browser-downloads/`, which the model cannot reach. The hidden browser still has no downloads. See [Browser downloads](plans/browser-downloads.md);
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

## The picture: computer control, the order of checks

[![The checks every computer control action passes](images/browser-02-computer-control.png)](images/browser-02-computer-control.svg)

Read the dark boxes from the top. The first one that answers wins. Steps 4 and 5 are the ones you feel: a card asks you, or the model steps back while you use the mouse.

Where in the code: `desktop/computer/controller.js` (the seven steps are listed in its header comment), `desktop/computer/policy.js` (never list, what asks, the pace), `desktop/computer/helper/main.swift` (password fields).

## Set up computer control (once)

1. Turn on "Let the model control this Mac" in Settings.
2. Choose **Computer > Set Up Permissions…**.
3. In each of Accessibility and Screen Recording, press the plus button, press Cmd+Shift+G, type `~/.margin`, add `Margin.app` (the small helper in that folder, not the Margin app you open) and switch on `Margin`.
4. If the list still has an older entry from before the rename (the helper's first name, `Llama` + `Computer`), select it and press the minus button. The old `~/.margin` app is left in place; Margin never deletes it.

The helper is built by `desktop/computer/helper/build.sh` (it needs Xcode's `swiftc`). It is built into `~/.margin/Margin.app`. It is rebuilt only when its source changes, because a rebuild makes macOS ask for permission again.

## What is tested, and what is not

Tested:

- The hidden browser filled in and submitted a real public form in a real container.
- The visible browser did the same in the real Electron app.
- The real Qwen model did both, and described a screenshot (`desktop/test/browser-model.mjs`, 9/9).
- Computer control's decisions, socket security and refusals (`desktop/test/computer*.{mjs,js}`).

**Not tested:** clicking, typing and screenshots of real apps. These need macOS permissions that only you can grant, so they have not been run.

Word is driven through its on-screen controls, like any app. There is no Word-specific scripting yet.
