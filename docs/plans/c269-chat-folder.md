# C-269: the fenced shell starts in the chat's own folder (built: `store/src/chatstore/shell_start.py`)

Status: built. The two questions below were built as proposed (a workspace chat with no folder of its own whose attached folders exclude the open folder starts in `work/`; a stored folder that is gone starts in `work/`, never in the open folder). It belongs to the shell fence ([shell-fence.md](shell-fence.md), S7 follow-up from the Opus review of #481).

## The problem

The page decides where a chat's tools work: `cwdFor()` in `stores/agentic/index.svelte.ts` returns the chat's own `cwd` (the folder chosen for it, kept on the conversation record), else its chat folder. The fenced shell does not use that. `server.py` (the `/api/shell/*` handler) passes `opened = workspace.current()`, the ONE folder the app has open right now, and `shell_routes.prepare` starts the command there and makes it writable in the fence.

So in a chat whose own folder differs from the open one (older chats, a chat moved to another project, a folder picked for one chat), a command starts in, and can write to, the open folder, with no card, while the page's check judged the call against the chat's own folder.

## What exists that helps

- The store already reads the chat's own folder: `store.get_many("conversations", [conv])[0]["cwd"]` (used where the request context is built, `server.py` around the folders text).
- `fence_scope` already refuses unsafe folders (home or a folder holding it, the data folder, a link, a FIFO), so a `cwd` read from the record goes through the same checks as the open folder.

## Proposal (one small PR)

1. In the shell handler, choose `opened` from the store, never from the request body (the body is page-controlled and already the thing the fence must not trust): the conversation record's `cwd` for `x-conversation-id` when it is a safe, existing folder; else `workspace.current()` only when that chat has no `cwd` AND the chat is in the workspace the open folder belongs to; else none (the command starts in the chat's `work/`).
2. The page's quick check already uses the chat's folder, so page and fence now agree. No page change.
3. `GET /api/shell/*` answers unchanged; a command whose start folder is none starts in the chat's `work/` as for a new chat.

## Tests (first, red)

- A chat with its own `cwd` differing from the open folder: the command starts in its `cwd`, and a write in the open folder is refused by the fence.
- A chat with no `cwd`: unchanged (starts in the open folder, as now) when the workspace matches; starts in `work/` otherwise.
- A request body that names a folder cannot change the start folder (positive control: the same body in the current code is ignored too).
- `cwd` that is a link, home, the data folder or missing: refused or ignored like `fence_scope` does for the open folder.
- Mutations: read `cwd` from the body; skip the record; skip the safety check.

## Questions for the maintainer

1. A chat without its own `cwd` in a different workspace than the open folder: start in `work/` (safer, proposed) or keep the open folder (today's behaviour)?
2. A stored `cwd` that no longer exists: tell the person (a card saying the folder is gone) or fall back to `work/` silently (proposed, with a line in the command's output)?

Not in this plan: the background-command routes (S10) take the same `opened`; they get the same fix in the same PR since they share `prepare`.
