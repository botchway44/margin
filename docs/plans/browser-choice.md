# Plan: browser choice, hidden by default, visible only when needed (C-418, #852)

Owner, 2026-12-16: "how do we make sure it [uses the visible browser when a login is needed] because that way things that need headless runs in the background can do it without clicking on the browser I am using", then "we need to be able to do that: let the hidden browser do those runs if the visible browser is not available". Approved with the recommendation for the open question: **the model asks before it starts using the person's visible, signed-in browser from work they did not just ask for.**

Paths: `UI/` = `ui/apps/chat/src/lib/`. Risk: **MEDIUM overall. Slice 3 changes a permission decision (HIGH-ish): Opus review.**

## What is there today (verified)

- **Two browsers, one tool set.** `browser_open` takes `where="background"` (default) or `where="app"` (`UI/utils/browser-tool.ts:83`). Background is the headless Chromium in a container (`store/src/chatstore/browser.py`, `browser/headless_daemon.py:165-197`). It is signed out, reaches only public sites and is shared by every chat (`owner[tab] = None` for chats). App is the desktop window (`desktop/browser/controller.js:1355`). It has its own cookie jar, 12 tabs per chat (`:40`, `:497`), and its tabs belong to one chat.
- **Routing:** `UI/services/browser.service.ts:122` sends `where === 'app'` to `runApp`. With no desktop bridge (a phone or a plain web page), `runApp` answers the error "The visible app browser only exists in the desktop app. Use where="background" instead." (`:55`). It does not fall back.
- **The signed-in gate already asks on an open.** `signedInUse` (`UI/utils/signed-in-access.ts:88-89`) makes `browser_open` with `where="app"` a kind `open` (a "changes" call). `decideSignedIn` (`:174`) refuses on Blocked, runs on Always allow and asks otherwise. The source is `strict_default` (`store/.../connectors/signed_in.py`), so out of the box **every** where=app open shows the existing card ("Open {site} as you, where you are signed in."). The gate is wired at `UI/stores/agentic/index.svelte.ts:1147-1168`, and the card goes through `gates.requestPermission(..., signedIn)` to `ChatMessageAgentTrace.svelte:420`, then `ChatMessageActionCardPermissionRequest.svelte`.
- **What is missing in the ask.** If the person set "Acting as you" to Always allow (without the everything switch), an open in their visible browser runs **silently**, from any turn, in any chat. That is the owner's case. Blocked refuses with "Do not try again." (`SIGNED_IN_BLOCKED`), so the model gives up instead of using the hidden browser.
- **Scheduled jobs** run in the store (`store/.../agent_run.py`). A job with the signed-in connector has it **replace** the hidden browser by tool name: "a later connector wins a name" (`agent_run.py:119-127`). It reaches the app through the bridge (`store/.../bridge.py`). With the app closed, every call fails ("needs the Margin app to be open: ... try again next time", `bridge.py:121`). The bridge docstring says "It never falls back to the empty headless browser": slice 2 changes that, on purpose and documented. A job never sees `where`, and its tabs are per run ("That tab was not opened by this job", `connectors/web.py:87`).
- **Results today carry no login signal.** `open` returns `status` only. `formatBrowserReply` (`browser-tool.ts:258-260`) adds "(the site answered HTTP 401)" and nothing else. A snapshot is all page text under `UNTRUSTED_NOTE` (`:266-278`).
- **A narrow desktop window is not "unavailable":** with no side panel the app browser shows in its own window (`controller.js:485-489`, `ensureWindow`). Only a page with no `window.desktop.browser` (a phone or the web) has no visible browser.

## Decisions

**1. Login-wall hint (hidden browser only).** A new page-side probe, `browser/login_wall.js`, is ONE function expression, like `page_script.js`, but a separate file so `page_script.js` and `pick_layer.js` stay untouched. The daemon runs it after `open`, `goto` and `snapshot` (`headless_daemon.py` `handle`/`on_tab`) and adds `wall: {"why": <enum>}` to the reply. The rules are cheap and in order; the first match wins:
- `status`: the main response was HTTP 401 or 403 (the daemon has `response.status`).
- `redirect`: the final URL differs from the requested URL, AND its path has a segment in `login, log-in, signin, sign-in, sign_in, signon, auth, authenticate, sso, oauth, session, sessions` (case-insensitive, segment match: `/blog/login-tips` does not match), OR its host is one of `accounts.google.com, login.microsoftonline.com, login.live.com, appleid.apple.com` or ends in `.okta.com` / `.auth0.com`.
- `captcha`: the title starts with "Just a moment", "Attention Required", "Verify you are human" or "Access denied", OR an iframe's src is on `challenges.cloudflare.com`, `hcaptcha.com` or `google.com/recaptcha`. Both need little text (main text under 800 characters).
- `password`: a **visible** `input[type=password]` that is NOT inside `header, nav, [role=banner], [role=navigation], dialog:not([open])`, AND little main text: `innerText` of `main` (or else `body`) with `header, nav, footer, aside, form` text taken away is **under 1,500 characters**. So a news site with a sign-in box in its header, and real articles, never triggers.
- The probe returns the enum only. It never returns page words. The daemon keeps `why` only if it is one of the four values, and so does the UI. A probe error means no hint.
- **Text (app-written, OUTSIDE any fence, the FIRST line of the result, before `UNTRUSTED_NOTE`):** `[Margin] This page needs a login (<reason>). The background browser is signed out. Tell the person, or if they want you to use their browser, open it with where="app".` For `captcha`: `... shows a robot check (CAPTCHA) ...`, same ending. The reasons are fixed words: "the site answered 401/403", "it sent you to a sign-in page", "a robot check", "a sign-in form and little else". The new `UI/utils/browser-hints.ts` holds them. `browser-tool.ts` is already 319 lines, so it only calls the helper.
- **Jobs** (`connectors/web.py` `format_page` and the open reply) get the job version: `[Margin] This page needs a login (<reason>). This browser is signed out and cannot log in: do not type a password; call hand_over with needs="input" and say which site, or say so in your report.`
- The app browser gets no probe: it is signed in, and a wall there is the person's to handle.

**2. Ask before the FIRST use of the visible browser in a chat.** The new pure helper `UI/utils/browser-choice.ts` has `firstUseAsk(input): boolean`. It applies ONLY to `browser_open` with `where="app"` and `decideSignedIn(...) === {action:'run', by:'setting'}`, which means Always allow came from the "changes" level. Under Needs approval the **existing** open card already asks, so nothing new is shown (no double prompt). Under Blocked, see decision 3. The card is skipped when any of these is true:
- the everything switch is on (`connectorPermissions.stored` entry for `signed_in_browser` `.everything === true`);
- the latest user message of this turn names their browser. `mentionsOwnBrowser(text)` matches: `my (own |signed-in |visible )?browser`, `the (visible|app|signed-in) browser`, `browser I('m| am) (logged|signed) in`, `where I('m| am) (logged|signed) in`, `Margin's browser`, case-insensitive, whole words. It does not match "a browser", "the browser" alone, or quoted page text;
- this chat already has an app tab (one `runApp({action:'tabs', chat, report:true})` read, the same call `appTabUrl` makes). A tab of this chat means the person is using the visible browser here;
- this chat has a "for this chat" answer from this card (in memory, keyed by conversation id, like `signedInChatGrants`; it ends on reload or when the levels change, through `connectorPermissions.codeEpoch`-style bookkeeping: reuse it, do not add a new store).
- Every other where=app open asks. **The app tab URL is NOT what is checked. The chat is.** The other app-N tools need an app tab of this chat anyway, so they are already "in use" and keep their existing per-kind asks.
- **Card:** a new component `SignedInUseCard.svelte`, a sibling in the same folder. `ChatMessageAgentTrace.svelte:420` routes to it when `visiblePermission.signedIn?.firstUse` is set. `SignedInUse` gains `firstUse?: true`, and no new `SignedInKind`, so no exhaustive switch changes. The card shows one question and one line (rule 22):
  - Title: **Use your signed-in browser?**
  - Line: `To open {site} as you. Background work normally uses the hidden browser, which is signed out.`
  - Buttons: **Allow once** (`ONCE`), **Allow for this chat** (`ALLOW_CHAT`), **Use the background browser** (`DENY`). Same testids pattern: `signedin-use-card`, `signedin-use-once`, `signedin-use-chat`, `signedin-use-bg`.
  - It has no "Always" button: the everything switch in Browser sign-ins is that.
- On **Use the background browser**, the call runs with `where="background"` and the decision-3 note says "The person chose the background browser". It does NOT go into `signedInRejected`: they refused the visible browser for this open, not the task. The existing card's Reject keeps its meaning.
- A chat that is not on screen asks like any pending permission (the existing needs-you path). Its app tab would be parked anyway (`controller.js:497-499`), so it never covers the person's page.

**3. Fallback: where=app never fails for lack of a visible browser.** This one rule lives in the new `UI/services/browser-fallback.ts`, which `browser.service.ts` calls for `browser_open` only. The open runs in the hidden browser and the result's first line is `[Margin] Your browser is not available here (<why>); I used the background browser, which is signed out. The tab is bg-N: browser_show and downloads do not work on it.` The login-wall hint of decision 1 still applies, so it comes right after. `<why>` is one fixed phrase per case:
- `no-bridge`: there is no `window.desktop.browser` (a phone or the web page).
- `not-running`: `bridge.run` throws (the controller is not up).
- `taken-over`: the controller's paused reply. `controller.js` adds `unavailable: 'taken-over'` to that reply when `action === 'open'`.
- `tab-limit`: the MAX_TABS throw. `controller.js` maps that error to `unavailable: 'tab-limit'` in the open branch. **2 lines in `controller.js`, no more** (it is over 1,000 lines).
- `blocked`: the signed-in level is Blocked. The gate turns the refusal into a fallback for `browser_open` with `where="app"` only. Every other app-N call on Blocked keeps `SIGNED_IN_BLOCKED`.
- `chose-background`: decision 2's third button.
- **Never a fallback** for a refused address, a redirect to another site (`guardOpen`), a time-out or any page error. Those stay errors, so the model is never silently moved to a signed-out session it did not ask for when the visible browser was in fact there. `expectHost` is dropped on fallback.
- **Never the reverse.** Nothing turns a background call into an app call. The hint only tells the model to ask, and a where=app call goes through decision 2.
- **Jobs (store):** at run start, `AgentRunner` pins `state["signed_in_off"] = not bridge.connected()` once. `plan(access, state)` leaves `SignedInBrowser` out of `owners` when it is pinned off AND `Web` is in the effective grants, so the hidden browser answers the tool names. The job prompt then uses the Web paragraph plus `The person's browser is not available for this run (the Margin app was closed), so you have the background browser, which is signed out. If a page needs a login, call hand_over with needs="input".` One `unavailable` entry goes into the run result: `{"source": "signed_in_browser", "reason": "the Margin app was closed: this run used the background browser, signed out"}`.
  - There is **no switch in the middle of a run**: an app that closes during the run keeps today's "(it closed during the job)" error, because the tabs differ.
  - A job whose grants exclude Web keeps today's failure.
  - The new method `BrowserConnector.available()` defaults to `usable()`. `SignedInBrowser` returns `driver.connected()`.

**4. Tool text** (`browser-tool-definitions.ts:23`, replacing the first two sentences, nothing else): `Open a web page in a new tab. where="background" (the default, use it unless told otherwise) is a hidden browser that is signed out: reading, looking things up, forms, scraping, anything nobody needs to watch, and all work the person did not ask to see. where="app" is the person's own signed-in browser in the desktop app: use it ONLY when they ask to see or use their browser, or when a page needs their login, CAPTCHA or payment AND they agreed. If the result says a page needs a login, tell the person and ask before using where="app". If they mean a page they already have open, call browser_tabs and use that app-N tab.` The `where` property description becomes `"background" (default, signed out) or "app" (the person's signed-in browser: only when they asked or agreed)`. The rest of the description stays (downloads, browser_show, browser_tabs guidance).

## Slices (one Sonnet builder each, in order; each starts after the previous merges)

**Slice 1: the hint and the tool text.** MEDIUM. Sonnet self-review, then an Opus diff read of the fence placement only.
- New `browser/login_wall.js` (about 90 lines).
- `browser/headless_daemon.py`: load the script like `PAGE_SCRIPT` and add `wall` on open, goto and snapshot (about 20 lines; if the file passes 420, move `refused_key` into a sibling).
- New `UI/utils/browser-hints.ts` (about 50 lines: the enum guard and the texts). `browser-tool.ts` `formatBrowserReply` puts the hint first when `where === 'background'`. The `Reply` type gains `wall?: { why: string }`, narrowed by the guard.
- `browser-tool-definitions.ts` (decision 4).
- `store/src/chatstore/connectors/web.py` (the job hint, same guard: about 15 lines).
- Docs: the `docs/BROWSER-AND-COMPUTER.md` "How the two browsers work" bullets.

**Slice 2: fallback when the visible browser is not there (chat and jobs).** MEDIUM. Because the jobs change moves a connector's ownership, an **Opus review** checks that a job never gains signed-in powers, and that the fallback is never mid-run.
- New `UI/services/browser-fallback.ts` (about 80 lines: `openWithFallback(request, signal, why?)` and the reason texts).
- `browser.service.ts` (call it for `browser_open` + app).
- `controller.js` (2 lines: `unavailable` on paused open and on the tab limit).
- `store/.../agent_run.py` (the pinned flag, `plan(access, state)` at both call sites `:122` and `:220`).
- `connectors/web.py`, `connectors/signed_in.py` (`available()`, the fallback prompt).
- `bridge.py` docstring.
- Docs: `docs/SCHEDULED-JOBS.md` and `docs/BROWSER-AND-COMPUTER.md` (a "When your browser is not there" paragraph).

**Slice 3: the first-use card and the Blocked fallback.** HIGH-ish (permissions): **Opus security review is required.**
- New `UI/utils/browser-choice.ts` (about 70 lines, pure: `firstUseAsk`, `mentionsOwnBrowser`).
- New `UI/services/browser-choice-gate.ts` (about 60 lines). It takes the gate inputs and returns `{ decision, firstUse, fallback }`. `index.svelte.ts` (1,732 lines, over the ceiling) gets **at most 15 lines**: the call, the `firstUse` flag passed into `requestPermission`, the `ALLOW_CHAT` / `DENY` handling for a firstUse card, and the `fallback` passed to `executeBrowserTool` as a new last parameter.
- New `SignedInUseCard.svelte` (about 70 lines).
- `ChatMessageAgentTrace.svelte` (the `{#if}` route, about 6 lines).
- `signed-in-access.ts` (`firstUse?: true` on `SignedInUse`, and `approvedNote` words for it).
- Docs: `docs/SECURITY.md` "signed-in browser" (one paragraph: the first use asks even under Always allow acting, everything skips it, Blocked falls back to the signed-out browser) and `docs/UI-CHANGES.md`.

## Scope fences

- Do not touch board files (`UI/components/app/board/`, `UI/utils/board/`, `UI/services/board-*.ts`, `store/.../connectors/board.py`), the Files tab (C-421 is running: `UI/components/app/files/`, `store/.../browser_file*.py`, `browser_files*.py`, `files_page.py`), `browser/pick_layer.js` or `browser/page_script.js`.
- **C-420 conflict:** C-420 (the board removal card) edits `ChatMessageActionCardPermissionRequest.svelte`. This plan **never edits that file**: the new card is a sibling component, routed one level up in `ChatMessageAgentTrace.svelte`. If C-420 also touches `ChatMessageAgentTrace.svelte` or `gates.svelte.ts`, slice 3 rebases on `main` after C-420 merges, and the `{#if}` goes before the existing card's block.
- No new `SignedInKind`, permission level, store route or saved setting. Do not change `decideSignedIn`'s order: Blocked still wins (it becomes a fallback only for an open). Do not change the other app-N asks.
- No `any`, `unknown` or `as` in new code. Narrow `wall` and `unavailable` with guards. New files stay under 300 lines, and no file over 1,000 grows by more than the lines stated above.

## Known traps (from earlier browser reviews)

- **Per-chat tab ownership:** the "already has an app tab" read must carry `chat: conversationId, report: true`. Without it the desktop answers with the OPEN chat's tabs, so a background chat would skip the card because of the person's tabs in another chat. Unit-test the call shape.
- **Agent calls need a chat id:** with `conversationId === null` (a draft), treat the chat as having no tabs and no grant, which means it asks.
- **"Tab N is not open" after a fallback:** the result must name `bg-N`, never `app-N`, and say browser_show will not work. The existing browser_show error tells the model to "open the page with where=app", so after a fallback the model could loop. The note above heads that off, and the e2e checks that the second scripted call (browser_show on bg-N) gets the existing refusal and no card.
- **Downloads:** the hidden browser has none. The fallback note says so, so the model does not promise a file.
- **Dialog guard / cursor:** neither runs for background tabs. The fallback path must not call `dialogsFor` or the cursor, and nothing in `controller.js` changes beyond the 2 lines.
- **Spoofed walls:** a page can fake a login look. The cost is only a hint, and the hint holds no page words, so it cannot carry an instruction. The real `password` field value is never read (only `type` and visibility).
- **Shared background context:** chats share the hidden browser's context, so a fallback tab is visible to `browser_tabs` in other chats (today's behaviour). Do not "fix" it here: log it as a board line if a reviewer flags it (rule 14).
- **Abort:** the fallback after a `runApp` throw must not swallow an `AbortError` (`abortable`); rethrow it as `executeBrowserTool` does.

## Tests and definition of done

**Unit**
- `UI` vitest `tests/unit/browser-hints.test.ts`: the enum guard (a forged `why` gives no hint); the hint is line 1 and comes before `UNTRUSTED_NOTE` in open, go and snapshot; none for `where === 'app'`.
- `browser-choice.test.ts`: every skip rule; `mentionsOwnBrowser` positives and negatives (negatives: "open it in a browser", "the browser" alone; "clear my browser history" matches and that is accepted: a needless skip only when the person already speaks of their browser); a draft chat asks.
- `browser-fallback.test.ts`: each `why`, never on a refused address or a redirect, `expectHost` dropped, AbortError rethrown.
- Store pytest: `test_browser_daemon_control.py`-style fake page for `wall` on open, goto and snapshot, plus a forged value dropped; `test_webtools.py` for the job hint; a new `test_agent_run_fallback.py`: bridge disconnected at start plus Web granted gives Web ownership, the prompt line and the unavailable entry; without Web, today's error; a disconnect mid-run is not switched.
- **DOM:** `desktop/test/login-wall-dom.mjs` (as `pick-dom.mjs` does: plain headless Chromium, local fixture server). Fixtures: a bare login page (password); a news page with a header login form and 3,000 words (no hint); a 401; a redirect to `/users/sign_in`; `/blog/login-tips` (no hint); a Cloudflare-style "Just a moment" page; a password field inside a closed dialog (no hint).

**E2E** `desktop/test/browser-choice.mjs` (the real Electron app, `support/rig.mjs` throwaway store, a scripted model through `mockServer`, `page.route` on `/api/browser/run` returning canned hidden-browser replies and recording each request: STATE, not wording). Run at 1440, 1024 and 768, and at 390 in a plain Chromium page with no desktop bridge:
- **hint:** a scripted `browser_open` (background) whose canned reply has `wall: {why: 'password'}` gives a tool result handed to the model whose first line starts `[Margin] This page needs a login`; the header-login canned reply (no `wall`) gives no such line;
- **card:** with "changes" set to Always allow through the store's PUT, a scripted where=app open shows `signedin-use-card` and not the old card. **Allow for this chat** lets the call go on (proof: the app browser's own "not a public web address" refusal of the local URL, as `signedin-approval.mjs` does). A second where=app open in the same chat shows no card; a new chat shows it again; a user message "open it in my browser" shows none; with everything on, none; under Needs approval only the OLD card appears (no double prompt);
- **choose background:** the third button records one `/api/browser/run` open request and the result's first line is the fallback note;
- **Blocked:** a where=app open shows no card, one hidden open request is recorded, and the result says `blocked`; a `browser_snapshot` on `app-1` is still refused with `SIGNED_IN_BLOCKED`;
- **taken over:** Take over through the bridge, then a where=app open gives a hidden request and `taken-over`;
- **390 (no bridge):** a where=app open gives a hidden request and `no-bridge`; no horizontal overflow, 44 px targets;
- the card at each width: no overflow, and buttons at least 44 px under 1024.

**Night eval (optional, ONLY when the owner says):** `desktop/test/browser-choice-eval.mjs` runs the real local model on 20 prompts: 10 that should stay background ("look up the weather in Accra", "summarise this public article") and 10 that should ask or use app ("check my Gmail", "the page I have open", "log in to my bank and ..."). It scores the `where` chosen and whether the model asked first after a hint. The results go to `docs/evals/browser-choice-<date>.md`. It is not run in CI, because of the GitHub minutes quota.

**Mutation checks** (file backup, never git):
1. In `login_wall.js`, drop the header/nav exclusion: the DOM test's header-login fixture goes red.
2. `firstUseAsk` ignores the chat-tab count: the e2e "second open, no card" goes red.
3. `browser-fallback.ts` falls back on any error: the unit test "refused address stays an error" goes red.
4. `plan()` ignores the pinned flag: `test_agent_run_fallback.py` goes red.

**Done:** `npm run check`, lint and build are clean; store pytest and ruff are clean; every number is in the PR; the e2e ran green against a production build; screenshots of the card at four widths; every stale doc line in the same PR (the `bridge.py` docstring, BROWSER-AND-COMPUTER, SCHEDULED-JOBS, SECURITY); board line C-418 and issue #852 closed with the last slice's PR.
