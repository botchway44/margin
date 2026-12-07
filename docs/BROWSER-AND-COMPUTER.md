# Browsers and computer control (the model's hands)

The hidden browser, the visible browser and computer control, with their safety rules. Back to the [README](../README.md).

Three things the model can use, all started on demand and all enforced outside the chat page:

| | Where it runs | For | Code |
|---|---|---|---|
| **Hidden browser** (`browser_*`, `where="background"`) | Chromium in a container next to the sandbox, same internal network and the same egress proxy (public sites only, private addresses refused) | reading, scraping, forms, anything nobody needs to watch | `browser/headless_daemon.py`, `store/src/chatstore/browser.py`, `POST /api/browser/run` |
| **Visible browser** (`browser_*`, `where="app"`) | A native macOS window of the desktop app: system title bar, frosted background, tabs, address bar, ⌘T/⌘W/⌘L/⌘[ menu, right-click menu, swipe to go back, Dock bounce + notification when it needs you | things you should see or join (log in, CAPTCHA); **Take over** hands the window to you | `desktop/browser/` |
| **Computer control** (`computer_*`, off by default) | A small Swift helper app, `LlamaComputer`, that owns the macOS Accessibility and Screen Recording permissions | opening and using Word, Notes, Finder... | `desktop/computer/` |

The two browsers share the tools `browser_open/snapshot/screenshot/click/type/select/press/scroll/back/eval/tabs/close`; a tab is named `bg-1` or `app-2`. A snapshot lists everything clickable with a number, so the model works from numbers, not guessed pixels. Pages are strangers' text: every result is marked as data, never instructions.

Safety, in short: the visible browser has its own cookie jar (never yours), no permissions, no downloads, at most 12 tabs, a 60 s limit per action (a stuck page is closed), and every request goes through the same egress proxy as the sandbox, which connects to the address it checked (so DNS rebinding and `::ffff:7f00:1`-style tricks get nowhere). The store also refuses requests whose `Host` is not `127.0.0.1`/`localhost`. Computer control asks you before using an app for the first time, before every piece of typing (it shows the text), and before risky keys and buttons (send, delete, save, quit...); it never touches Terminal, System Settings, Keychain or password managers, cannot type into password fields, steps back while you use the mouse or keyboard, shows a red border while it is in control, and **⌘⇧Esc stops it**. The rules are in `desktop/computer/policy.js`, applied in the main process whatever the chat's own tool-approval setting says.

Computer control setup (once): turn on "Let the model control this Mac" in Settings, then **Computer > Set Up Permissions…** and switch on `LlamaComputer` under Accessibility and Screen Recording. The helper is built by `desktop/computer/helper/build.sh` (needs Xcode's `swiftc`) into `~/.llama-ui-lab/LlamaComputer.app` and rebuilt only when its source changes, because a rebuild makes macOS ask again.

What is tested, and what is not: the hidden browser filled and submitted a real public form in a real container; the visible browser did the same in the real Electron app; the real Qwen model did both, and described a screenshot (`desktop/test/browser-model.mjs`, 9/9). Computer control's decisions, socket security and refusals are tested (`desktop/test/computer*.{mjs,js}`), **but clicking, typing and screenshots of real apps need macOS permissions that only you can grant, so they have not been run.** Word is driven through its on-screen controls like any app; there is no Word-specific scripting yet.
