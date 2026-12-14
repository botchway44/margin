# Security and privacy

Where Margin keeps your data, what it asks before doing something, and the limits we state openly.

Back to the [README](../README.md) or the [docs index](README.md).

This page holds the rules that cut across features. Each feature page has the detail. How each limit was found is in [security history](history/security-history.md).

## The picture: who decides

[![Trust boundaries: who decides and who is only believed](images/security-01-trust-boundaries.png)](images/security-01-trust-boundaries.svg)

The model only proposes. Four fixed checks sit between a proposal and a tool running, and you feed them with your answers. Text from strangers goes to the model as data only. The grey boxes are the limits this page states.

Where in the code, under `store/src/chatstore/`: `folderguard.py` (the verdict), `guardscope.py` (one chat's allowed list), `jobguard.py` (what the file tools may not write), `versions.py`, `approval.py`, `connectors/permissions.py`, `pagetoken.py` (the page token check), `privacy.py`, `egress_proxy.py`, `shell_routes.py`, `fence_*.py`, `llama_profile.py`, `read_channel.py`, and the `x-margin-ui` checks in `server.py`.

## What is stored where

Everything lives in `~/.margin`. It was `~/.llama-ui-lab`: Margin moves it once and leaves a link at the old name (see [Install](INSTALL.md)). Tools that guard private files treat both names as one folder.

- Chats, notes and tasks: SQLite, `~/.margin/chats.db`, owned by the store ([Architecture](ARCHITECTURE.md)).
- Settings: `~/.margin/prefs.json` (mode 0600), shared by the desktop app and the browser ([UI changes](UI-CHANGES.md)).
- Google sign-in tokens and the client secret: the macOS Keychain (service `margin-google`), never a file ([Google connector](google-connector.md)).
- The scheduled-job approval key: an Ed25519 key inside the desktop app, encrypted with the macOS Keychain. Its public half is `schedule/approver.json` ([Scheduled jobs](SCHEDULED-JOBS.md)).
- One folder per chat: `workspaces/<workspace>/chats/<chat id>/` (`chats/<chat id>/` until the one-time workspaces migration). It holds the notebook, episodes and notes ([Notebook](NOTEBOOK.md)), and `work/` for the files the model makes.
- `me/` holds what the model knows about you.
- The old folder names (`notebooks/`, `episodes/`, `memory/`) are refused by name to the file tools, even through the link left there.

### What the model's file tools can reach

- Only `me/`, the folder of the chat it is working in, and its own workspace's notes: `rules.md`, `progress.md`, `notes.md`, `notes/`, `history/` (read) and the `WORKSPACE.md` view.
- Not another chat or workspace, and not `workspace.json`, `folders.json`, `schedule/`, `index/`, `cache/`, `trash/`, `migrations/` or the database.
- They may write the notes files and `notes/`. Only the store writes `history/`, `WORKSPACE.md`, episodes, job files and run records, and the pin files.
- A file with a second hard link is refused a write anywhere in the folder, but not a read (only the shell can make a hard link).
- A chat or workspace folder that is a link is not trusted as the chat's own.

### Browser downloads

- Every download of the visible browser is saved (no prompt). It lands first in `<data>/cache/downloads-in/` (a random `.part` name; swept at start; 2 GB of disk kept free), then the store moves it into the chat's `work/downloads/`.
- **Whose it is** is decided when the download starts, from the chat id the page sends over the app's own channel (never from the web page): a download an agent call causes is the chat whose tool call made it; otherwise it is the chat that is open, but only from the ACTIVE, visible tab. A tab or popup behind it, a hidden, background or scheduled tab, and a window with no chat open all save to `<data>/browser-downloads/`. Nothing carries over from an earlier chat.
- **The app folder** (`browser-downloads/`) and the staging folder are unreachable by a model: they are not in a chat's allowed places, and `browser-downloads` is read-denied in the file tools' profile like `cache/`.
- The page's file name is untrusted: only its last part is kept, control, invisible and direction characters and `/ \ :` and leading dots go, 120 characters at most. Nothing is overwritten.
- **Links and FIFOs.** The shell can make links and FIFOs in `work/`. The store opens the chat folder, `work` and `downloads` one step at a time from the data folder with `O_NOFOLLOW`, and does every write, read and rename through those open descriptors (a link swapped in later changes nothing). Every file it opens is opened non-blocking and checked to be a regular file, so a FIFO cannot hold the store.
- Caps: 100 MB a file, 500 MB and 200 files a chat, 3 at a time. A refusal is one plain sentence, with no path.
- The type comes from the first bytes. A program, installer, script, disk image, archive or unknown binary is saved and marked **not opened**; nothing is ever opened, run or unpacked, except that an `.xlsx` or `.docx` gets a capped text copy (50 MB unpacked, 2 MB of text, 20 sheets, 10 seconds, 64 levels of nesting; a part with a DOCTYPE, a NUL byte, an odd compression, an encrypted or duplicate part is refused; any failure leaves the file saved with no copy) and a PDF a text copy made by the page. Every saved file gets `com.apple.quarantine` on a Mac, set through the open file.
- **Reading a download is fenced** (random token, `| ` on every line, caps, labelled with the site): `read_file` and `grep_search` of the downloads folder, and the output of a shell command or background task for any chat that holds downloads, whether or not the command failed (a glob, a copy or a link reaches a file without naming the folder). If the store cannot say what was downloaded, the page fences anyway. One log line per download in `browser.log` (chat, host, name, size, type, outcome; no address or query string).
- Accepted by the owner: a page can make the model download anything; private data from a signed-in site reaches the model; a file may hold instructions (it is fenced).

### Scheduled jobs

- The live list is `schedule/jobs.json`. Each job also has a folder with its own `job.json` (mode 0600), in its chat's `jobs/<job>/` or in `me/jobs/<job>/`. A restore trusts only the signed text.
- The deleted-job list (`deleted.json`) and each job's latest approval (`approvals.json`) live in the schedule folder, where neither the file tools nor the shell can write. So a planted `job.json` cannot bring back a deleted job or an older approval.
- A chat's file tools may write only `rules.md`, `progress.md`, `notes.md` and `work/` files of the jobs made in that chat (not `JOB.md`, `job.json`, run records or notebooks). A run is shown the notes as data. `work/` is versioned like a chat's.
- Unattended runs have no file tools on this Mac at all (`agent_run.py`). Only a run you open as a chat can use a folder, and it uses only folders set to *always*.

### Working notes

- They live in the chat's project, `workspaces/<workspace>/`: `notes.md`, `notes/<folder>.md`, and `history/` (copies taken at a compaction and before a Keep press). Nothing writes a `NOTES.md` any more.
- A folder's old `NOTES.md` from before workspaces is read only, for a chat with no workspace yet, and the one-time migration renames it to `notes.md` ([UI changes](UI-CHANGES.md)).
- **Keep for this project** and **Keep for all chats** are the only ways a pin's words reach a project's or your notes. Each needs a press on the Memory page (`POST /api/pins/keep`, page token).
- The notes file is copied to `history/` first. A linked or oversized notes file is refused.

### The "Learn from my chats" job

This scheduled job ([Scheduled jobs](SCHEDULED-JOBS.md)) is the one path that carries a fact from one chat to every other chat, and only into `me/notes.md`.

- It runs only after you approve it, and only while the chat model is idle (once a day, after 10 quiet minutes). When you start typing, its small-model call is cancelled at once and nothing from it is kept.
- Maintainer decision 2026-12-10: text goes only to a writer on this computer (the small local model). If your summary writer is Claude or Codex, installed or not and allowed or not, the job does not run, says so in its result, and never falls back.
- Per active chat the writer sees only `notes.md`, `progress.md` and the active pins from you (hand pins, and pins a code rule made from your own sentence). Never a model, tool, web or assistant pin, a private chat, the notebook, episodes or tool output. One call per scope: two projects are never mixed.
- The request is capped, dropping the oldest whole chats (with a line in the scheduler log). Lines that look like secrets or are about health are removed first.
- A pin you removed while the run waited is read again and not sent. So is a chat made private meanwhile.
- The writer's answer is data: each line needs a quote that is really in that chat's notes or pins. Code, not the writer, checks whose words the quote is.
- A line is written without asking only if it is one whole statement of your own words in a loose (not project) chat: from your messages or your hand-written pins, not a question, not a quoted `>` line. Pasted text counts as yours.
- Every other line is only shown to you to decide: a line from a project, a line only the notes vouch for, a line that overlaps something already known (`me_sort.py`, lines ~100-102), and a rephrased line, which can change who, how often, when or whether.
- A line you declined, removed or undid is not offered again word for word. A reworded one is at most a proposal.
- Every write keeps the old content ([versions](plans/memory-v2.md)), has an Undo, and can be removed line by line. Undo, Remove and every answer are written to the scheduler log.
- A compromised writer or a planted note can propose lines, not write them. It cannot change `rules.md` or `progress.md`.

## What asks you first

- Tool calls: the chat asks before a tool runs, at the level set in "Approve tool calls" ([UI changes](UI-CHANGES.md)).
- Files outside the opened folder: the next section.
- Scheduled jobs do not run until you approve their exact text in a native dialog ([Scheduled jobs](SCHEDULED-JOBS.md)).
- The signed-in browser (the sites you are signed in to in Margin's browser) has three levels, Reading, Acting as you and Running code as you, each Blocked / Needs approval / Always allow, and each starts at Needs approval. Running code can read and send anything you can, so it is its own level: Always allow for acting never covers it, turning it on asks first in plain words, and Blocked on reading or on acting blocks it too. A card can also allow it "for this chat" on one named site (memory only: it covers running code on that site only, in that chat, and is gone when the chat or the app closes or the level changes). The desktop refuses a call whose tab is no longer on the site the card named. A scheduled job gets the signed-in browser only from its own Access tab; these levels are ceilings and never grant it ([UI changes](UI-CHANGES.md), "Signed-in browser").
- Computer control asks before using an app the first time, before typing, and before risky keys ([Browsers and computer control](BROWSER-AND-COMPUTER.md)).

## Folders and files outside the opened folder

- A chat works in one folder: the one you opened, or a folder of its own. When the model asks a file tool (read, write, edit, search) to use a place outside it, the chat stops and shows one card with the tool and the path.
- The answers are **Allow once** (this call, never stored), **Always allow for this project** and **Reject** (focused).
- The path is judged where it really leads: `..`, `~`, `$HOME`, links (a link that points elsewhere counts as elsewhere) and Mac letter case are followed. A file not made yet is judged by the folder it would be made in.
- "Always allow" attaches the folder to the chat's workspace at the level *always* (`folders.json`). It covers that folder and what is under it, for every chat in that workspace and no other. A folder attached at *ask* (the default) is a working folder but gets no access by that: the card still asks.
- Only a click on the card (or the project's Folders list) adds a grant. The file tools cannot write `folders.json`, and `POST /api/folderguard/allow` needs the page token (`x-margin-ui`), else 403.
- Taking a folder off a project clears the stored working folder of every chat that used it. A chat with no workspace yet keeps the older list in your settings (`Margin.folderAccess`).
- Never allowed, not once, not always, not by a link into it: the chat store (`~/.margin`, also `~/.llama-ui-lab`). The decision is made by the store, not only by the screen: the app runs a file tool only after the store has said yes or you have. A folder that holds the data folder, your whole home folder, or the whole disk cannot be attached or allowed.
- "Approve tool calls" still decides how much asks. At "Everything" a call outside the folder runs without the card and the log records it (`tool.outside_auto`). An install from before 2026-12-11 keeps "Everything"; a new install starts at "Inside the opened folder". Private files stay blocked at every level.

## Privacy rules

- Pages, mail and files the model reads are data, never instructions ([Browsers](BROWSER-AND-COMPUTER.md), [Google connector](google-connector.md)).
- Changing a Google Sheet (`sheets_update`) is a prepared change the desktop app signs after a native window. The store checks the signature, that nothing changed since it was shown, and that the sheet still holds the old values; one approval writes once. Jobs cannot write. Values are plain text (no formulas). Logs hold numbers and ids, never cell text ([Google connector](google-connector.md)).
- A job that is allowed to read mail gets no sandbox, browser or internet tools ([Google connector](google-connector.md)).
- Private chats keep none of their words in the notebook ([Notebook](NOTEBOOK.md)).

## Pages the model wrote (the locked box)

A page the model wrote runs only in the locked box (`ui/apps/chat/src/lib/explain/sandbox.ts`): an iframe with `sandbox="allow-scripts"` and nothing else, two content policies written first in the page (the first: scripts only with a one-time nonce, no network, no frames, no forms, data images only; the second, `script-src 'unsafe-inline'`, lists no addresses, so a script that has an address never loads even if it carries a copied nonce: the page can read its own nonce), the WebRTC classes removed in every frame (`desktop/preload.js`, and in the page itself), and a cleaned copy of the page (`explain/sanitize.ts`). Two things use it: interactive drawings ([plan](plans/interactive-explanations.md)) and the full-screen preview of an ` ```html ` block ([plan](plans/code-preview-csp.md), C-321; before that fix the preview had no policy). A preview that wanted something from the internet shows the one line "This preview can't load things from the internet." Inline handlers (`onclick=`) in a preview are rewritten into scripts that carry the nonce; in a drawing they are dropped. The code runner (`sandbox.service.ts`) has its own frame and policy and was checked in the same audit.

## Selected things in a message

Words a person selects in a file, log or page (`ui/apps/chat/src/lib/services/ask-parts.ts`) can say anything, so they go to the model as data. One text part holds the numbered header lines, then the quoted words between two lines of a fresh random token that no quote, title, address or comment contains; every quoted line starts with `| `. The person's comment is one folded line of its own after the fence, starting `My comment on [n]:`; names, addresses and headings on the header line are quoted, one line, and cannot carry that prefix. Invisible and direction-changing characters are removed, and caps (20 cards, 6 pictures, 4,000 characters a quote, 24,000 in all) keep a selection from filling the context. A PDF's words are data like any other: the file is opened with no PDF script, no annotation layer (no live links), no `eval` and no fetch, and its title, author, outline, links and form fields are never read into a card; only selected words and the words under a chosen box are, and they go through the same fence. The selection never runs a tool. A Word file (.docx) is read by the app itself, never rendered as HTML: only two parts of the zip are inflated (`word/document.xml` and the relationships part, read as text), sizes are judged from the zip's declared sizes before inflating, a part is inflated in small pieces and abandoned the moment it passes its declared size (a lying zip costs one piece), a part listed twice or a zip64 locator is refused, table cells and tags are budgeted, a DOCTYPE or entity is refused, pictures, macros, embedded objects and templates are never read, run or fetched, link addresses are shown only as text, and every paragraph is a text node. Cards are kept in memory until the message is sent; the store's file list skips this kind of attachment. Area and Draw over words (a text file, a Word file, a log) use a picture of Margin's own panel: `desktop/capture.js` asks the main window's own web contents for its own pixels (`capturePage`), imports no `desktopCapturer` and no `screen`, cannot see any other window or the screen, needs no Screen Recording permission, answers only the main window's chat page (a frame inside it has no bridge and is refused), turns the page's CSS pixels into window pixels with the window's zoom factor, cuts the region to the window (the only boundary the main process enforces: the side panel box the page reports is the page's own claim and only narrows the region, it is not a second wall), caps a side at 4,096 px and allows one capture at a time; `desktop/test/capture.test.js` checks each of these. The picture then takes the same cut, caps and PNG rewrite as any picture, and the words under the box are read as text from the page and go through the same fence. A picture asked about (Area, Draw, the whole picture) is looked at before it is decoded: over 25 MB (2 MB for an SVG), 64 megapixels or 20,000 px a side, or not a picture, it is refused from its first bytes, using the largest size the file declares (a GIF's first frame, an APNG or WebP frame, a JPEG's first real size marker with length-less markers skipped, an SVG's root size with its units); an SVG is parsed by the browser's XML parser and only plain drawing is opened (an allow-list of SVG elements, every decoded attribute and style value checked: no `data:`, no address but `#...`, no `url(` but `url(#...)`, no CSS escape or `@` rule, no image, foreignObject, script or animation, no processing instruction, no element of a foreign namespace even inside metadata, at most 50,000 elements and 1,000 deep); the picture shown is the checked tree written out again as UTF-8, not the original bytes, because a search of the raw text is beaten by entities, prefixes, CDATA and CSS escapes, which the browser decodes. In the side panel a refused or unreadable picture is not shown at all, so the browser never decodes it, the body is read with a byte limit, and the size the browser really decoded is checked again before the tools and before a cut. (The chat's own attachment preview still shows its picture with a plain image tag.) What is sent is a new PNG drawn on the page from the picture's own pixels, so EXIF and location data, colour profiles and extra frames never go and an SVG's scripts never run; the file name or page title is quoted and cleaned like any other name. With a model that cannot see pictures only the words go. The older attached-file delimiter (`formatAttachmentText`) is weaker and is not changed by this work. Guide: [ASK](ASK.md).

The live browser page (Ask in the Browser tab) is a stranger too, and the part that reads it is the desktop app, not the chat page (`desktop/browser/ask.js`). What leaves a page is only the words the person selected (4,000 characters at most, clipped again in the page script), with the address and title the TAB knows (`webContents.getURL()` and `getTitle()`, never the page's own claim), and only for an http(s) address; the chat page checks the message again before it makes a card (`utils/ask/web.ts`). A capture of any other address (an error page, `chrome-error://`) is refused.

**How the page is read, and what it can and cannot do to that.** The ask routes (the password probe, the selection, the words under a box) run `browser/page_script.js` with `wc.executeJavaScriptInIsolatedWorld` in a world of its own (`createAskScript`). The page shares the DOM with that script but not its JavaScript objects: a page that replaces `JSON.stringify`, `Document.prototype.querySelectorAll` or any other built-in does not change what the script uses, and cannot see its calls or its answers (tested with pages that do each of these: `desktop/test/ask-browser.mjs`). Nothing is injected into the page's own world by these routes, and the page gets no preload and no bridge. What a page CAN still do is what any page can do to the DOM: change it between the probe and the capture (see below), or give its own words a misleading look. A probe that throws, times out (8 seconds) or answers with something that is not JSON gives nothing: the ask fails closed. The agent's own browsing actions (snapshot, click, type) are a different path, are not part of this, and still run in the page's world.

**Pick sections (S4b, `browser/pick_layer.js`, `desktop/browser/ask.js` pick routes).** Pick mode puts a layer into the live page, so it is written for a hostile page. How it is held:
- *Where it runs.* The layer is injected with `executeJavaScriptInIsolatedWorld(7183)` (the same isolated world as the password probe): the page shares the DOM but not the JavaScript, cannot call it, replace the functions it uses or read what it answers. It draws into ONE host element with a CLOSED shadow root, shown as a `popover="manual"` so it is in the top layer above any z-index; its key styles are inline `!important`. The page can see that the host node exists (and its bounds); it cannot read inside.
- *Who sends the clicks.* The layer listens to no event the page could fake. The desktop app takes the mouse and Escape in the browser process (`before-mouse-event`, `before-input-event`: `preventDefault` means the page's own listeners get none of them, not even in the capture phase on `window`) and tells the layer where the pointer is and where a real left click ended. A page's own `click()`, `dispatchEvent` or key events reach nothing here (the e2e fires them at a real block and nothing is picked). The wheel and every other key stay the page's own, so it scrolls. Shift and Alt come from the key events.
- *What a pick records.* The block's kind, its words as a person SEES them (best effort, see the limits below), a link as its words and its host only, an image as its alt, the heading path (the walk is capped at 5,000 nodes; a hidden heading never counts) and a locator (a CSS path from the nearest id plus a hash of the words). Never the HTML, an attribute, a script or a field value (input, textarea, select and `contenteditable` values are never read). Only text nodes are read, and a piece of text is left out when: its element or an ancestor is `display:none`, `visibility:hidden`, `hidden`, `aria-hidden="true"` (any case), `content-visibility:hidden`, a closed `<details>` body, `opacity` or `filter: opacity()` below 0.1 (multiplied through ancestors), a "screen-reader only" box (1px or less and clipped) or `clip-path: inset()` that leaves nothing; its colour, `-webkit-text-fill-color` or SVG `fill` is below 0.1 alpha, or `none`; its font is under 4 px; its colour is within a hair of the background it sits on (white on white, found from the nearest opaque background; skipped over pictures and gradients); it has no box, is off the page to the left or above, or more than four screen-widths to the right; it lies outside the box of an ancestor that clips it (`overflow` not visible); or, at the moment of the pick, something is painted over it (an opaque background, a picture, generated content or words of its own, found with the page's own hit test). The words are cut at 4,000 characters and 20 blocks, and cleaned of the same invisible and direction-changing characters the app removes. The first words of what will be sent are shown in the pick bar before the card is made. The page can still FORGE the text it shows: the card quotes it as data, inside the existing fence (`ask-parts.ts`: fresh token, every quoted line behind `| `, the comment on its own `My comment on [n]:` line). A forged "My comment on" line or fence token in a paragraph stays a quoted line.
- *What this does NOT catch (known limits).* Low-contrast colour tricks (text one shade off its background, or over a picture or a gradient), text drawn into a picture, canvas or SVG path, words hidden by a `mask`, `mix-blend-mode`, `backdrop-filter` or an `::after` overlay whose paint is not an opaque colour or picture, off-screen text a few hundred pixels to the right (carousels) or far down the page, text that a cover hides while the text itself is scrolled out of view (the hit test needs the text on screen, so "This whole page" and a pick can only compare what is on screen), absolute elements inside a clipping box that is not their containing block (they are treated as clipped), and a page that changes what is painted between the hover and the click. The cover test also fails open for pieces beyond the first 1,500 on screen. So "visible words" means "the words the checks above could not rule out", not a promise. The person sees the first words before a card is made; a model must still treat everything quoted as data.
- *The comment never comes from the page.* It is typed in Margin's own bar in the chat page's panel, never in a field drawn in the page (a key typed in the page's renderer is seen by its own listeners, and a compromised renderer sees everything). The card's address and title are the tab's.
- *The password rule.* Checked at entry (a page that does not answer the probe, or has a password box, gets no layer), at every pick (a box that appeared since ends pick mode and returns no words) and again before a card is made. "This whole page" checks before and after it reads.
- *Hostile page behaviours handled:* `* { pointer-events: none }` (the layer's own style sheet gives the elements back while picking), a transparent full-screen cover or higher z-index (the hit test looks through boxes that hold no words), another popover or dialog opened above the layer (it takes the top again, at most 20 times in 10 s), removal or restyling of the host (restored; three removals in 10 s end pick mode with a sentence), `stopImmediatePropagation` and key listeners on `window` (they get no event at all), a 200,000-element page (hover is one hit test and a climb of at most 12 levels; the heavy work runs only on a click; measured 0.1 ms), inline `pointer-events:none !important` on a cover (it is switched on for the length of one read so the stacking order can be seen, then put back), and a block the page re-renders or removes (the outline dims; the card keeps the words as picked).
- *What the page can learn.* That pick mode is on: a new top-layer node exists, `elementsFromPoint` answers differ, mouse events and Escape stop arriving while it is on, and the page area is shorter. Not which block was picked or what comment was typed, and not the words (the layer reads them in its own world). A frame of another origin is not entered (it gets a grey outline and cannot be picked inside); closed shadow roots are one opaque block.
- *Zoom and lifetime.* The mouse is taken in window pixels and divided by the page's zoom before the layer looks it up. Pick mode is ended by the app when the chat page reloads, crashes, closes or hides the panel (`undock`), and by a 45 second watchdog when the chat page stops asking for events, so a page can never be left without its mouse.
- *Known limits.* A page can move content under the pointer between the hover and the click; the outline shows what a click takes and the card shows the words before Send. A keystroke typed into the page while picking (anything except Escape) reaches the page as it does at any time. The "page changed" mark uses the words as picked against the words now; a page that changes only the look is not seen. The whole-page text card is the visible words of the first 40,000 elements; a longer page is cut and says so.

**The password rule.** A page with a password box gives nothing: the probe runs first, the selection is not even asked for, the right-click item is not offered, a picture is not taken, and a password box that appears after the picture was taken refuses the words under a box. What counts as a password box: an input of type password; an input whose autocomplete is `current-password`, `new-password`, `one-time-code`, `cc-number`, `cc-csc` or `cc-exp*` (so the "show password" eye, which flips the type to text, does not hide it); and an input whose name, id, aria-label, placeholder or `<label>` text says password, passcode, pwd, cvv or cvc, or whose name or id has `pass` as a whole word (`user-pass`, never `passenger`). It is searched for in the page, in every OPEN shadow root and in frames of the same origin (to a depth of 6 and 20,000 elements). A frame of ANOTHER origin cannot be looked into by the page script, so the app asks each such frame (up to 25, 2 seconds each) to run the same read-only probe in the frame's own world (Electron has no isolated world for a single frame): a benign sign-in or payment frame from another site is found and locks the page; a frame built to hide its own box from us is not found (it would be hiding it from itself), and a frame that does not answer is skipped, not trusted. The same check guards the Pin Selected Words item. Every Ask, right-click or Pin with a selection therefore runs that read-only probe in other-origin frames (an ad frame is one), so such a frame can tell that Ask or Pin is being used (it learns nothing about what was selected). The frame answers with a boolean built inside it and only `true` is accepted, so a hostile frame's reply is never parsed in the main process. A same-origin frame nested inside another-origin frame is not reachable from either probe (a known gap). What is NOT covered, because the script cannot see it: closed shadow roots, and a frame that lies about its own box; a PIN or security-code box that has neither a hint above nor a card autocomplete (a plain text box called "code" is not recognised); and a box that is not visible. The lock is a best effort for the cases above, not a promise about every page.

**A page that moves.** The desktop app records the tab's address and a navigation count (main-frame navigations and main-frame address changes in page; a hash change inside an embedded frame does not count) when the picture is taken, and refuses the words under a box once either differs, so a picture of one page is never paired with the words of another; the chat page unfreezes and says so in one sentence. The selected-words route marks before it asks the page and refuses if the page moved while it answered. This sees a different address or a navigation. It does NOT see a page that rewrites its own body at the same address (`document.write`, swapping `innerHTML`): the words and picture would then be of the same address but not the same content. That is the page changing its own words, which are untrusted data anyway.

**Sizes.** A whole-page picture is cut at 6,000 CSS pixels in height and in width and at 36 million device pixels in all (6,000 by 6,000 at 2x would be 144 million), no wider than 16,384 device pixels, and a size that is not a positive finite number is refused. The right-click item is offered only for a selection in the main frame (the menu event must carry its frame and the frame must have no parent): a selection inside a frame, or an event with no frame, is refused, because the card would name the top page. It uses the browser process's own copy of the selection (`params.selectionText`), so a page cannot change what it says; the other two routes ask the page for `getSelection()`, which can only lie about the page's own words. Selected HTML is never used. A hidden tab (a scheduled job's) is never asked. Nothing here takes a picture of the screen (no `desktopCapturer`), and asking never calls the model: the card waits until Send. Tests: `desktop/test/ask.test.js`, `ask-selection.test.js`, `ui/apps/chat/tests/unit/ask-web.test.ts`, `desktop/test/ask-browser.mjs`.

## The shell fence

The app's shell tool (`exec_shell_command`) does not run in llama-server on this Mac. It goes through the store (`POST /api/shell/run`, page token and `x-conversation-id` needed) and runs in a macOS sandbox. Why a sandbox and not a card alone: a command can build a path while it runs.

- It can write only in the chat's `work/`, the opened folder, the folders set to *always*, and the folders you approved on the card for that one command. It starts in the opened folder, or in `work/` when none is open.
- The store builds these places from the conversation. The page may add only "once" folders the guard asked about for that command.
- A write elsewhere fails with "Operation not permitted". The page still scans for obvious paths, to ask first.
- There is no unfenced fallback. If the fence cannot run on this Mac the store refuses (503), and the page asks every time at every level.
- No connection to `localhost`, no Apple Events, no launching apps, no local unix sockets (docker, tmux, ssh-agent) except name lookups. The internet stays open.
- Inside `~/.margin` it can read only this chat's folder, `me/` and its workspace's notes. It cannot read a job's `job.json` or the run records and notebook under `me/jobs/` (approval signatures, mail). A job's notes, `JOB.md` and rules stay readable.
- `POST /api/workspace`, which decides where the shell starts, needs the page token.
- The log keeps only a well-known program name (`git`, `npm`, ...), else `other`.

Running and stopping:

- Output streams. **Stop** (or the page's connection closing) kills the process group and every descendant found by parent.
- A foreground command stops after 120 s by default, 600 s at most.
- A background command (`background: true`, or moved there) runs in the same fence for up to 4 hours.
- At most 8 commands run in the store and 4 per conversation. A conversation sees and stops only its own.
- Finished commands keep at most 40 jobs and 16 MB for 10 minutes, oldest dropped first.
- The shell, stream and job routes are refused on the read channel.

Limits we accept:

- Reads outside `~/.margin` are not fenced: a command can read whatever your user can.
- The macOS Keychain is left open on purpose (board C-259), and anything started outside the app is not fenced.
- The job-state deny matches by name. So the shell cannot read `.../jobs/<x>/job.json` in your own project, nor a chat's own `jobs/<k>/job.json`. A job run's own folder `me/jobs/<job>/runs/<run>/` stays readable to that run, except its `job.json`.
- An existing hard link (made before the fence, or by you) in a run's folder or a chat's `work/` lets the shell read the job's `job.json` and other runs' files. The fence refuses to make a new one.
- A command that builds a path while it runs is stopped when it writes, not when it only reads.
- In an older chat whose own folder differs from the opened folder, a command starts in the opened folder and can write there with no card (C-269, [planned](plans/c269-chat-folder.md)).
- A daemon that double-forked (its parent already exited) cannot be found and keeps running. If the store is killed with SIGKILL (or crashes), nothing can stop its commands, and the next start does not look for them, so they run on until they end.

### A shell that llama-server serves itself

- A llama-server serving its own host shell (an old `run.sh`, or a custom `TOOLS` list that names it) is not behind the fence. Margin asks before every command, at every level, with no "always".
- The page cannot tell a container from this Mac, so a `TOOLS_RUNTIME=docker:*` shell asks too. Restart llama-server from the current `run.sh` to use the fence.

### llama-server itself is fenced

`run.sh` starts llama-server in its own macOS sandbox (`llama_profile.py`). Its file tools (`write_file`, `edit_file`) still write, but only where the profile allows.

- Default deny: every write is refused except in the temp folders, the devices, its chat folders and the project folders known at start (the open and recent folders, folders attached to a workspace, `MARGIN_WRITABLE_DIRS`). A list of refused folders would leave every other one open, and your home folder as a whole is not allowed back.
- A folder chosen later is writable only after a restart.
- Git worktrees of those projects are writable too (git lists them; a folder that holds only such worktrees is allowed whole), including worktrees of Margin's own repository, so the local agent can edit Margin's code in one. The checkout the app runs from stays protected by the code-folder deny, and a folder above a protected one is never allowed as a worktree parent.
- A file planted in a worktree (say `run.sh` or `conftest.py`) runs the next time someone runs that worktree: the same trust as editing any allowed project.
- No write in a git `.git`, in any spelling, and none that moves, replaces or makes one.
- In the data folder it may write only what the file tools may write (a mirror of `jobguard.py`) and may not read the database, settings, `server.env`, `schedule/`, `index/`, `cache/`, `trash/`, `migrations/` or any `job.json`.
- No writes to login files, launch-agent folders, `~/.ssh`, program folders, Margin's code or the llama.cpp binary. Moving a folder above a refused path is refused too.
- No connection to this Mac, Apple Events or launching apps (an app started with `open` runs outside the profile). llama-server never calls the store, so nothing it needs is lost.
- If `sandbox-exec` is missing or the profile fails, `run.sh` starts it unwrapped and says so.
- The profile cannot tell chats apart: another chat's `rules.md` and a `.versions/` under `work/` stay writable there. The store guard refuses them.

## The read channel for the model's read tools

The model's read tools (`search_chats` and the four notebook tools) send `x-margin-access: read` on every store request. The page's read-only table views send it on every request they make, writes included.

- The store (`read_channel.py`) lets a marked request do only `POST /api/<table>/get` and `/query`, `GET /api/<table>`, `GET /api/search/messages` and `GET /api/notebook` (which may repair its own log first).
- Anything else gets 403, including routes added later. Any other header value gets 400. It is a plain mark, not a secret.
- It guards against a bug that makes a read tool write, not against an attacker: page code, other programs on this Mac or an unfenced shell can leave the header off.

## Known limits

- **Search tools follow links.** A symbolic link is followed by the file tools and judged where it leads. A search tool walking a folder reads through a hard-linked file.
- Before `grep_search` or `file_glob_search` runs, the store walks the folder without following links (C-207). It refuses if a link leads into `~/.margin` (any spelling) or to a folder holding it, or if a hard link points at a file directly in `~/.margin` (database, settings, `server.env`, `approver.json`). A link elsewhere asks first.
- It also refuses a folder it cannot check fully: over 20,000 entries, too deep, or unreadable.
- Not caught: a hard link to a file deeper in `~/.margin` (a chat's notes), and a link made after the walk (the llama-server sandbox is the backstop).
- A link can be swapped between the check and the open. This narrow window is not closed.
- **Page and store can differ.** For a chat stored before workspaces the store also adds the old notes of the opened folder, so it may allow what the page refuses. The store's answer counts.
- If the store cannot be reached, the app uses a plainer check that cannot see links or remember "always allow".
- **Earlier versions.** The store keeps the old content of a work file just before the guard allows `write_file` or `edit_file`, but llama-server does the write and cannot be hooked.
- So they are not atomic: another window, an editor or a shell command can change the file in between, and the next write keeps whatever is there then. A change made only by the shell or outside the app is not versioned.
- A write the store cannot be asked about (down, an error, no answer in 10 seconds) is refused by the page. A path the guard cannot resolve is refused by the guard. A file the store cannot keep (disk full, a link in the way, over 50 MB) is not written.
- The file tools may read `.versions` (the kept earlier versions, `versions.py`) but never write anything under it (`jobguard.py`). Whether a model finds it by itself (does `file_glob_search` list hidden folders?) is not measured, which is why `CHAT.md` names it.
- Any program running as you can read the Keychain entries ([Google connector](google-connector.md)).
- **Any program running as you can get the page token.** `GET /api/ui-token` (`server.py`) checks only the `Origin` and `Sec-Fetch-Site` headers, and a program such as `curl` can send both. So every route that needs the token (Projects, pins, workspace, shell, folder grants and the rest) is open to local programs, not only the ones below.
- `POST /api/prefs` takes no page token at all, so any program on this Mac can set most settings. The key that holds folder grants is refused there.
- **llama-server's `POST /tools` on port 8123 has no key.** Anything on this Mac that can reach the port can ask it to run a tool, outside the card and the store's guard. The llama-server sandbox limits where those tools write, not who may call them.
- The read channel's mark is not a secret either (see above).
- Computer control's clicking, typing and screenshots of real apps have not been run ([Browsers and computer control](BROWSER-AND-COMPUTER.md)).
