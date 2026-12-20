# Approve-all for the signed-in browser's "run code" (board: browser-approve-all, owner request 2026-12-12)

Risk: HIGH. It changes what the model may do as the person on their signed-in sites. Opus security review before merge.

## What exists today

- The card (`ChatMessageActionCardPermissionRequest.svelte`) text comes from `signedInLine()` in `utils/signed-in-access.ts`. For `kind: 'code'` there is no Always allow.
- `decideSignedIn(setting, kind)` forces `ask` for code whatever the setting. Called from ONE place: `executeTool` in `stores/agentic/index.svelte.ts`, after unreadable arguments and "rejected" are refused.
- Levels live in the store (`connectors/permissions.py`, `connector-permissions.json`, source `signed_in_browser`, groups `reads` and `changes` plus per-tool entries), set by `PUT /api/connectors/signed_in_browser/permissions` (needs `x-margin-ui`), shown in `SignedInAccess.svelte`.
- Jobs ask the store only `is_blocked(...)`. A setting is a ceiling, never a grant; a job gets the signed-in browser only through its own Access tab.
- The desktop binds the call to the site (`expectHost`/`approvedHost`): it refuses if the tab is on another site, the page moved or an open redirected.
- `logEvent('tool.signed_in_once' | '_always' | '_rejected' | '_refused', ...)` with `{host, kind, tool}`, never code text.

## Design

### Data shape: the third level

The level is a per-tool entry of `browser_eval` in the SAME file and PUT (values `blocked` | `ask` | `allow`, validated by `_check_tools`). Not a group, because `browser_eval` is in `changes` and a group value would also move click, type, open. Rules (store `effective`, page `effectiveSetting`):
1. Blocked on Acting as you (`changes`) blocks code too.
2. Otherwise the tool's own entry.
3. Otherwise **Needs approval**, even if Acting as you is Always allow (existing users keep asking).

The connector declares `permission_own = ("browser_eval",)`. In `permissions.py`: changing the Acting group no longer erases the code level, and `group_setting` ignores the own tool (Acting never shows "Mixed").

### The grants and where each is checked

| grant | kept where | covers |
|---|---|---|
| Allow once | nowhere | this call |
| Allow for this chat | page memory `signedInChatGrants: Map<conversationId, Set<host>>`; gone on reload, restart or chat delete | run code on THAT site in THAT chat (not reading) |
| Always allow running code on all sites | store `tools.browser_eval = "allow"` | any site, in chats |

**The single check** is the pure `decideSignedIn(setting, use, chatGrants)`, setting read fresh at call time. Order (pinned by a test): 1. `blocked` refuses (a grant never beats it). 2. `allow` runs. 3. A chat grant runs it only if the grant set has the exact host (leading `www.` ignored), host non-empty, kind is `code` or `read`. 4. Else ask. `executeTool` has no other path to a run. Chats are enforced in the page like every connector level; the store cannot see a chat's tool call (a store-side chat check would be decoration). The model's `js` goes only through the existing `browser_eval` path.

### Jobs

A job never goes through the page, so a chat grant cannot reach it. In the store `allow` for `browser_eval` reads only as "not blocked": it grants a job nothing. Blocked (direct or via Acting) refuses in jobs. Tests pin all three.

### The card

For `kind: 'code'` only: `Allow once` + the "More allow options" menu (`ButtonGroup` + `DropdownMenu`) + `Reject`, with two items: "Allow for this chat: run code on <site>" (only when the site is known) and "Always allow running code on all sites" (opens a confirmation first; decision sent only after "Turn on"). Read, open, act cards unchanged. `SignedInCodeConfirm.svelte` is shared by the card and the Assistant access row; Cancel changes nothing.

### Assistant access

A third row "Running code as you" with the same `SettingMenu`; Always allow opens the confirmation, other values save at once.

### Logging

New `tool.signed_in_chat`, `tool.signed_in_chat_used`, `tool.signed_in_setting`, same fields, never the code. The result's first line says `allowed once`, `allowed for this chat`, `always allowed (now saved)` or `always allowed in your settings`.

## Threat list

| threat | answer |
|---|---|
| Prompt-injected page calls `browser_eval` | Default asks. A chat grant runs only on the chosen site (desktop refuses other hosts). Always allow is what the person accepted after plain-words confirmation. |
| Chat grant leaks to another chat | Map keyed by conversation id |
| Grant for site A used on B | Exact host compare; empty host never matches |
| Grant covers acting | kind must be `code` or `read` |
| Level survives Blocked | Blocked read fresh each call, refuses before the grant; Blocked on Acting blocks code |
| Card open, then Blocked set, then answered | The answer is for the already-gated call (same as every card today); the new grant is checked against Blocked on the next call |
| Two calls in one turn | One pending card per chat, sequential |
| Jobs | `allow` is only "not blocked"; Blocked refuses; Access tab still required |
| "Always" saved without confirmation | Sent only after "Turn on" |
| Wrong value saved | Store validates |
| Old per-tool `browser_eval` entry | Nothing in the UI wrote one; the API could; now read as the level; no migration |

## Files

Store: `connectors/base.py`, `signed_in.py`, `permissions.py`, `server.py` (one `declare` argument); no `desktop/main.js` change. Page: `signed-in-access.ts`, `connector-permissions.ts`, `tools.enums.ts` (`ALLOW_CHAT`), `gates.svelte.ts`, `index.svelte.ts`, the card, `SignedInAccess.svelte`, new `SignedInCodeConfirm.svelte`. Docs: `UI-CHANGES.md` "Signed-in browser", `SECURITY.md`, `plans/connectors.md` and any line saying run code has no Always allow.

## Tests (red then green)

Store `test_signed_in_permission.py` (default asks for code even when Acting is Always allow; PUT validates; persists; Blocked on Acting blocks code; own level survives an Acting change; no "Mixed"; job cases). Unit `signed-in-access.test.ts`, `signed-in-flow.test.ts` (decision order, host and kind scope, per-chat grant, Blocked beats grant, Always saves `tools.browser_eval`, no code in logs). Client `signedin-code-card.svelte.test.ts`. E2E `desktop/test/signedin-code.mjs` (approach of `signedin-approval.mjs`) at 1440/1024/768/390. Mutation: remove host scope, the other-site unit and e2e go red.

## After the security review (same PR)

- Blocked on Reading OR Acting blocks running code.
- "Allow for this chat" covers running code only, not reading; it ends when the run-code level changes (`connectorPermissions.codeEpoch`).
- The level is stored as `levels.browser_eval`, not `tools`: an older per-tool Allow or Needs approval is ignored (asks; never loosens), an older Blocked still blocks.
- The desktop refuses `eval` while the tab is loading.
- Follow-ups (not in this PR): rate limit on run-code calls; ports in the e2e rigs; the stale `arch-03-tool-approval` diagram.
