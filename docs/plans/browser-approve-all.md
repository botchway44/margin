# Approve-all for the signed-in browser's "run code" (board: browser-approve-all, owner request 2026-12-12)

Risk: HIGH. It changes what the model may do as the person on their signed-in sites. An Opus security review is needed before merge.

## What exists today (read from the code, not from memory)

- The card: `ui/apps/chat/src/lib/components/app/chat/ChatMessages/ChatMessageActions/ChatMessageActionCard/ChatMessageActionCardPermissionRequest.svelte`. Its text comes from `signedInLine()` in `ui/apps/chat/src/lib/utils/signed-in-access.ts` ("Run code on <site> as you; ..."). For `kind: 'code'`, `alwaysLabel()` and `alwaysChange()` return null, so there is no Always allow.
- The decision: `decideSignedIn(setting, kind)` in the same file. Today it forces `ask` for code whatever the setting says. It is called from ONE place on the call path: `executeTool` in `ui/apps/chat/src/lib/stores/agentic/index.svelte.ts` (about line 1081), after `argsOfCall` (unreadable arguments are refused first) and after the "rejected" check.
- The levels live in the store: `store/src/chatstore/connectors/permissions.py`, file `connector-permissions.json`, source id `signed_in_browser`, two groups (`reads`, `changes`) plus per-tool entries. Set through `PUT /api/connectors/signed_in_browser/permissions` (needs `x-margin-ui`). Shown by `SignedInAccess.svelte` ("Assistant access").
- Jobs: `agent_run.py` and `toolsources/*` ask the store only `is_blocked(...)`. A setting is a ceiling, never a grant. A job gets the signed-in browser only through its own Access tab.
- The desktop browser binds the call to the site: the page sends `expectHost` (`approvedHost`) and the desktop refuses when the tab is on another site, a read finds the page moved, or an open was redirected (`desktop/test/signedin-approval.mjs` drives it).
- Logging: `logEvent('tool.signed_in_once' | '_always' | '_rejected' | '_refused', conv, { host, kind, tool })`. No code text is logged. A call that runs by setting logs nothing today.

## Design

### Data shape: the third level

The level is a per-tool entry of `browser_eval` in the SAME file and the SAME PUT (no new endpoint, no new file version):

    {"connectors": {"signed_in_browser": {"groups": {...}, "tools": {"browser_eval": "allow"}}}}

The three values are the existing ones (`blocked` | `ask` | `allow`), validated by the existing `_check_tools` (the tool must be one the connector lists). It is a tool entry and not a group because `browser_eval` is in the `changes` group, and a group value would also move click, type and open.

Rules for this "own level" tool, in the store (`permissions.effective`) and mirrored in the page (`effectiveSetting`):

1. Blocked on Acting as you (the `changes` group) blocks code too. Code can never be looser than the Acting ceiling for Blocked.
2. Otherwise the tool's own entry, if there is one.
3. Otherwise **Needs approval**, even when Acting as you is Always allow. Existing users keep asking: today's Acting level never covered code, so it still does not.

The tool is declared by the connector (`permission_own = ("browser_eval",)`, passed to `ConnectorPermissions.declare`). Two knock-on rules, both in `permissions.py`:

- Changing the Acting group no longer erases the code level (group changes drop the group's per-tool entries; the own tool is left alone). Without this the level would quietly reset to Needs approval.
- `group_setting` ignores the own tool, so the Acting row never shows "Mixed" because code differs.

### The grants and where each is checked

| grant | kept where | covers | checked |
|---|---|---|---|
| Allow once | nowhere | this one call | the card answer |
| Allow for this chat | memory of the page: `AgenticStore.signedInChatGrants: Map<conversationId, Set<host>>`; gone on reload, restart, or when the chat is deleted | run code on THAT site, in THAT chat (not reading) | `decideSignedIn` |
| Always allow running code on all sites | the store: `tools.browser_eval = "allow"` | run code on any site, in chats | `decideSignedIn` (and the store's ceiling for jobs) |

**The single check** is `decideSignedIn(setting, use, chatGrants)` in `signed-in-access.ts`. It is a pure function that takes the setting (read fresh from the store at call time), the call (`kind` and `host`) and the chat's own grants. Its order, which a test pins:

1. `blocked` refuses (a chat grant never beats Blocked).
2. `allow` runs.
3. A chat grant runs the call only when ALL hold: the grant set contains the call's host exactly (a leading `www.` ignored), the host is not empty, and the kind is `code` or `read`.
4. Everything else asks.

`executeTool` calls it for every browser call and has no other path to a run; the "rejected" refusal and the unreadable-arguments refusal come before it. Chats are enforced in the page, as every level of every connector is today; the store cannot see a chat's tool call. The store enforces the jobs side (it is the one that owns the file and the job runner). I did not add a store-side chat check because chats do not pass through the store for tools (the page calls the desktop bridge), so such a check would be decoration.

The model-written `js` is passed on only through the existing `browser_eval` path (`toRequest` then the desktop `eval`); this change adds no new evaluation.

### Jobs

A job never goes through the page, so a chat grant cannot reach it. In the store `allow` for `browser_eval` is only ever read as "not blocked" (`is_blocked`), so it grants a job nothing: a job still needs the signed-in browser in its own Access tab. Blocked (directly, or through Acting as you) refuses in jobs. Tests pin all three.

### The card

For `kind: 'code'` only: `Allow once` + the existing "More allow options" menu pattern (`ButtonGroup` plus `DropdownMenu`, aria-label "More allow options") + `Reject`. Two menu items, each one plain-words line:

- "Allow for this chat: run code on <site>" (shown only when the site is known)
- "Always allow running code on all sites"; it opens the confirmation first, and the decision is sent only after "Turn on".

Read, open and act cards are unchanged (the same three buttons). The confirmation is one small component (`SignedInCodeConfirm.svelte`) shared by the card and the Assistant access row. Cancel changes nothing.

### Assistant access

A third row "Running code as you" with the same `SettingMenu` (Blocked / Needs approval / Always allow). Choosing Always allow opens the confirmation; nothing is saved until "Turn on". Other values save at once.

### Logging

`logEvent` gets `tool.signed_in_chat` (a card answered "for this chat"), `tool.signed_in_chat_used` (a later call ran on the grant) and `tool.signed_in_setting` (a call ran by the saved level). Fields are the same `{ host, kind, tool }`; never the code. The line at the start of the tool result says `allowed once`, `allowed for this chat`, `always allowed (now saved)` or `always allowed in your settings`.

## Threat list

| threat | answer | test |
|---|---|---|
| A prompt-injected page makes the model call `browser_eval` | With the default the person is asked. With a chat grant the call can run only on the site the person chose, and the desktop refuses if the tab is on another site (`expectHost`). With Always allow the person accepted exactly this, after the plain-words confirmation. | unit: grant is host scoped; e2e: another site still asks |
| A chat grant leaks into another chat | Map keyed by conversation id; the check receives only that chat's set | unit + e2e: new chat asks |
| A grant for site A used for site B | exact host compare in the one function; empty host never matches | unit |
| A grant covers acting (click/type/open) | kind must be `code` or `read` | unit |
| Level survives after being set to Blocked | Blocked is read fresh at every call and refuses before the grant is looked at; Blocked on Acting blocks code too | unit + e2e + store |
| Race: card open, then the person sets Blocked, then answers the card | The answer is for the call already gated. The desktop still binds the site. (The same property as every card today; documented.) The grant added by that answer is checked against Blocked on the next call. | unit (Blocked after grant) |
| Race: two calls in one turn | One pending card per chat; calls run one after another | existing |
| Jobs | store treats `allow` as not blocked only; Blocked refuses; Access tab still required | store tests |
| The "always" answer saved without a confirmation | the decision is sent only after "Turn on"; Cancel closes with no decision and no save | unit (client) + e2e |
| A level saved with a wrong value | store validates | store test |
| The unreadable-arguments call | refused before the gate (unchanged) | existing |
| Old per-tool `browser_eval` entry in the file | Nothing in the UI wrote one before; the API could. It would now be read as the level. Documented here; no migration | n/a |

## Files

- store: `connectors/base.py` (attribute), `connectors/signed_in.py`, `connectors/permissions.py`, `server.py` (one argument at the `declare` call). No `desktop/main.js` change.
- page: `utils/signed-in-access.ts`, `utils/connector-permissions.ts`, `enums/tools.enums.ts` (`ALLOW_CHAT`), `stores/agentic/gates.svelte.ts`, `stores/agentic/index.svelte.ts`, the card, `SignedInAccess.svelte`, new `SignedInCodeConfirm.svelte`.
- docs: `docs/UI-CHANGES.md` "Signed-in browser", `docs/SECURITY.md`, `docs/plans/connectors.md` and any other sentence that says run code has no Always allow.

## Tests (written first, red then green)

- store `store/tests/connectors/test_signed_in_permission.py`: default Needs approval for code even when Acting is Always allow; PUT validates the value; it persists; Blocked on Acting blocks code; own level survives an Acting change; Acting row is not "Mixed"; a job: Blocked refused, Always allow for code is not a grant (job without the Access tab never reaches the desktop).
- unit `ui/apps/chat/tests/unit/signed-in-access.test.ts` and `signed-in-flow.test.ts`: the decision order, host scope, kind scope, grant per chat, Blocked beats a grant, Always answer saves `tools.browser_eval`, no code text in log events.
- client `ui/apps/chat/tests/client/signedin-code-card.svelte.test.ts`: the card shows Allow once + "More allow options" + Reject with the two items; the confirm dialog; Cancel emits nothing; Turn on emits ALWAYS; the Assistant access row.
- e2e `desktop/test/signedin-code.mjs` (copy of the approach of `signedin-approval.mjs`: real Electron, throwaway store, mock model, a refusing local address, `--use-mock-keychain`, temp HOME), widths 1440/1024/768/390.
- mutation by file backup: remove the host scope in the grant check; the other-site unit test and the e2e step must go red.

## After the security review (same PR)

- Blocked on Reading OR Acting blocks running code (store `effective`, page `effectiveSetting`).
- "Allow for this chat" covers running code only, not reading. It also ends when the run-code level changes (`connectorPermissions.codeEpoch`).
- The level is stored as `levels.browser_eval`, not in `tools`: an older file's per-tool Allow or Needs approval is ignored (asks; the upgrade never loosens), an older per-tool Blocked still blocks.
- The desktop refuses `eval` while the tab is loading.
- Follow-ups (not in this PR): rate limit on run-code calls; ports in the e2e rigs; the stale `arch-03-tool-approval` diagram (`.fig` and exports).
