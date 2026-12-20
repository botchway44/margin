# Plan: browser choice, hidden by default, visible only when needed (C-418, #852)

Owner, 2026-12-16: "how do we make sure it [uses the visible browser when a login is needed] because that way things that need headless runs in the background can do it without clicking on the browser I am using", then "we need to be able to do that: let the hidden browser do those runs if the visible browser is not available". Approved with the recommendation for the open question: **the model asks before it starts using the person's visible, signed-in browser from work they did not just ask for.**

`UI/` = `ui/apps/chat/src/lib/`. Risk: **MEDIUM overall; slice 3 changes a permission decision (HIGH-ish): Opus review.**

## What is there today (verified)

- **Two browsers, one tool set.** `browser_open` takes `where="background"` (default) or `"app"`. Background is the headless Chromium in a container: signed out, public sites only, shared by every chat. App is the desktop window: own cookie jar, 12 tabs per chat, tabs belong to one chat.
- With no desktop bridge (phone, plain web page) `where="app"` answers an error; it does not fall back.
- **The signed-in gate already asks on an open:** `signedInUse` makes `browser_open` with `where="app"` a kind `open`; `decideSignedIn` refuses on Blocked, runs on Always allow, asks otherwise (source is `strict_default`, so out of the box every app open shows the existing card).
- **Missing:** with "Acting as you" on Always allow (no everything switch), an app open runs **silently** from any turn in any chat: the owner's case. Blocked refuses with "Do not try again.", so the model gives up instead of using the hidden browser.
- **Scheduled jobs** run in the store. A job with the signed-in connector has it **replace** the hidden browser by tool name and reaches the app through the bridge; with the app closed every call fails. The bridge docstring says "It never falls back to the empty headless browser": slice 2 changes that, on purpose.
- Results carry no login signal today (`open` returns `status` only).
- A narrow desktop window is not "unavailable" (the app browser opens its own window). Only a page with no `window.desktop.browser` has no visible browser.

## Decisions

**1. Login-wall hint (hidden browser only).** New probe `browser/login_wall.js` (one function expression, separate from `page_script.js`/`pick_layer.js`), run by the daemon after `open`, `goto`, `snapshot`; adds `wall: {"why": <enum>}`. First match wins:
- `status`: main response HTTP 401 or 403.
- `redirect`: final URL differs from requested AND its path has a segment in `login, log-in, signin, sign-in, sign_in, signon, auth, authenticate, sso, oauth, session, sessions` (segment match; `/blog/login-tips` does not), OR host is `accounts.google.com`, `login.microsoftonline.com`, `login.live.com`, `appleid.apple.com`, `*.okta.com` or `*.auth0.com`.
- `captcha`: title starts "Just a moment", "Attention Required", "Verify you are human" or "Access denied", OR an iframe on `challenges.cloudflare.com`, `hcaptcha.com`, `google.com/recaptcha`; both need main text under 800 chars.
- `password`: a **visible** `input[type=password]` not inside `header, nav, [role=banner], [role=navigation], dialog:not([open])`, AND main text (minus header, nav, footer, aside, form) under **1,500 chars**.
- The probe returns the enum only, never page words; daemon and UI keep `why` only if one of the four values; a probe error means no hint.
- **Text** (app-written, OUTSIDE any fence, FIRST line, before `UNTRUSTED_NOTE`): `[Margin] This page needs a login (<reason>). The background browser is signed out. Tell the person, or if they want you to use their browser, open it with where="app".` (captcha: "shows a robot check (CAPTCHA)"). Fixed reasons in new `UI/utils/browser-hints.ts`; `browser-tool.ts` (319 lines) only calls it.
- **Jobs** (`connectors/web.py`): "...This browser is signed out and cannot log in: do not type a password; call hand_over with needs="input" and say which site, or say so in your report."
- The app browser gets no probe.

**2. Ask before the FIRST use of the visible browser in a chat.** Pure `UI/utils/browser-choice.ts` `firstUseAsk(input)`: only for `browser_open` `where="app"` where `decideSignedIn(...) === {action:'run', by:'setting'}` (Always allow from "changes"). Under Needs approval the existing card already asks (no double prompt); Blocked is decision 3. Skipped when: the everything switch is on; the latest user message names their browser (`mentionsOwnBrowser`: "my (own |signed-in |visible )?browser", "the (visible|app|signed-in) browser", "browser I'm logged in", "Margin's browser", etc., whole words, not "a browser" or quoted page text); this chat already has an app tab (one `runApp({action:'tabs', chat, report:true})` read); or this chat has a "for this chat" answer from this card (in memory by conversation id, ended via `codeEpoch`-style bookkeeping, no new store). The chat is checked, not the tab URL.
- **Card:** sibling `SignedInUseCard.svelte`, routed from `ChatMessageAgentTrace.svelte` when `signedIn?.firstUse`; `SignedInUse` gains `firstUse?: true`, no new `SignedInKind`. One question (rule 22): **Use your signed-in browser?** "To open {site} as you. Background work normally uses the hidden browser, which is signed out." Buttons **Allow once**, **Allow for this chat**, **Use the background browser** (testids `signedin-use-card`, `-once`, `-chat`, `-bg`). No Always button: the everything switch is that.
- **Use the background browser** runs the call with `where="background"` and a note; it does NOT go into `signedInRejected` (they refused the visible browser for this open, not the task).
- A chat not on screen asks like any pending permission; its app tab would be parked anyway.

**3. Fallback: where=app never fails for lack of a visible browser.** New `UI/services/browser-fallback.ts`, called by `browser.service.ts` for `browser_open` only. The open runs hidden; result first line: `[Margin] Your browser is not available here (<why>); I used the background browser, which is signed out. The tab is bg-N: browser_show and downloads do not work on it.` then the login-wall hint. `<why>`: `no-bridge`; `not-running` (`bridge.run` throws); `taken-over` (controller's paused reply adds `unavailable: 'taken-over'` on open); `tab-limit` (MAX_TABS throw mapped to `unavailable: 'tab-limit'`; **2 lines in `controller.js`, no more**); `blocked` (Blocked turns the refusal into a fallback for app opens only; other app-N calls keep `SIGNED_IN_BLOCKED`); `chose-background`.
- **Never a fallback** for a refused address, a redirect to another site (`guardOpen`), a time-out or page error (so the model is never silently moved to a signed-out session when the visible browser was there). `expectHost` is dropped on fallback. **Never the reverse:** nothing turns a background call into an app call.
- **Jobs (store):** at run start `AgentRunner` pins `state["signed_in_off"] = not bridge.connected()` once. `plan(access, state)` leaves `SignedInBrowser` out of `owners` when pinned off AND `Web` is granted, so the hidden browser answers; the job prompt says the person's browser is unavailable (app closed) and to call `hand_over` with `needs="input"` for logins; one `unavailable` entry `{"source": "signed_in_browser", "reason": "the Margin app was closed: this run used the background browser, signed out"}` goes into the run result. **No switch mid-run** (an app that closes keeps today's error). A job without Web keeps today's failure. New `BrowserConnector.available()` defaults to `usable()`; `SignedInBrowser` returns `driver.connected()`.

**4. Tool text** (`browser-tool-definitions.ts`, replacing the first two sentences only): `where="background"` (default) is a hidden browser, signed out, for reading, lookups, forms, scraping and any work nobody needs to watch; `where="app"` is the person's own signed-in browser: use it ONLY when they ask to see or use it, or when a page needs their login, CAPTCHA or payment AND they agreed. If a result says a page needs a login, tell the person and ask before using `where="app"`. For a page they already have open, call `browser_tabs` and use that app-N tab. The `where` property becomes `"background" (default, signed out) or "app" (the person's signed-in browser: only when they asked or agreed)`.

## Slices (one Sonnet builder each, in order, each after the previous merges)

**Slice 1: the hint and the tool text.** MEDIUM; Sonnet self-review, Opus diff read of fence placement only. `browser/login_wall.js` (~90 lines); `headless_daemon.py` (`wall` on open, goto, snapshot, ~20 lines); `browser-hints.ts`; `formatBrowserReply` puts the hint first when `where === 'background'`; decision 4 text; `connectors/web.py` job hint; docs `BROWSER-AND-COMPUTER.md` "How the two browsers work".

**Slice 2: fallback when the visible browser is not there (chat and jobs).** MEDIUM; **Opus review** that a job never gains signed-in powers and fallback is never mid-run. `browser-fallback.ts`; `browser.service.ts`; `controller.js` (2 lines); `agent_run.py` (pinned flag, `plan` at both call sites); `web.py`, `signed_in.py` (`available()`, prompt); `bridge.py` docstring; docs `SCHEDULED-JOBS.md`, `BROWSER-AND-COMPUTER.md` ("When your browser is not there").

**Slice 3: the first-use card and the Blocked fallback.** HIGH-ish: **Opus security review required.** `browser-choice.ts` (pure), `browser-choice-gate.ts` (returns `{decision, firstUse, fallback}`); `index.svelte.ts` (1,732 lines, over the ceiling) gets **at most 15 lines**; `SignedInUseCard.svelte`; `ChatMessageAgentTrace.svelte` (~6 lines); `signed-in-access.ts`; docs `SECURITY.md` "signed-in browser" (first use asks even under Always allow acting; everything skips it; Blocked falls back to the signed-out browser) and `UI-CHANGES.md`.

## Scope fences

- Do not touch board files, the Files tab (C-421 running), `browser/pick_layer.js`, `page_script.js`.
- **C-420 conflict:** C-420 edits `ChatMessageActionCardPermissionRequest.svelte`; this plan never edits it (sibling card routed one level up). If C-420 also touches `ChatMessageAgentTrace.svelte` or `gates.svelte.ts`, slice 3 rebases after C-420 merges, `{#if}` before the existing card's block.
- No new `SignedInKind`, level, route or setting. Do not change `decideSignedIn`'s order (Blocked still wins; becomes a fallback only for an open). No `any`/`unknown`/`as`. New files under 300 lines.

## Known traps

- The "has an app tab" read must carry `chat: conversationId, report: true` (else a background chat skips the card because of tabs in another chat); a draft chat (`conversationId === null`) asks.
- After a fallback the result names `bg-N`, never `app-N`, and says browser_show and downloads will not work (else the model loops on "open with where=app").
- Dialog guard and cursor do not run for background tabs. A faked login look costs only a hint (no page words in it; the password value is never read). A fallback tab is visible to `browser_tabs` in other chats (today's behaviour; log a board line if flagged, rule 14). The fallback must rethrow `AbortError`.

## Tests and definition of done

- **Unit:** `browser-hints` (forged `why` gives no hint; hint is line 1 before `UNTRUSTED_NOTE`; none for app), `browser-choice` (every skip rule; `mentionsOwnBrowser` positives and negatives; draft asks), `browser-fallback` (each `why`; never on refused address or redirect; `expectHost` dropped; AbortError rethrown); store pytest for `wall`, the job hint and `test_agent_run_fallback.py`.
- **DOM** `desktop/test/login-wall-dom.mjs` with local fixtures (bare login, news page with header login (no hint), 401, `/users/sign_in` redirect, `/blog/login-tips` (none), "Just a moment", password in a closed dialog (none)).
- **E2E** `desktop/test/browser-choice.mjs` (real Electron, scripted model, `page.route` on `/api/browser/run`; STATE not wording) at 1440/1024/768/390 (390 plain Chromium, no bridge): hint line; first-use card (and no card for second open, new chat asks, "open it in my browser", everything on, Needs approval shows only the old card); background button gives a hidden open with the fallback note; Blocked gives one hidden open and `blocked` while `browser_snapshot` on `app-1` stays refused; taken-over; `no-bridge`; no overflow, 44 px targets.
- **Night eval (only when the owner says):** `browser-choice-eval.mjs`, 20 prompts on the local model, results to `docs/evals/`; not in CI.
- **Mutations:** drop header/nav exclusion; `firstUseAsk` ignores chat tabs; fallback on any error; `plan()` ignores the pinned flag.
- **Done:** check, lint, build, pytest, ruff clean; numbers in the PR; e2e green on a production build; card screenshots at four widths; stale docs fixed (`bridge.py` docstring, BROWSER-AND-COMPUTER, SCHEDULED-JOBS, SECURITY); C-418 and #852 closed with the last slice.

