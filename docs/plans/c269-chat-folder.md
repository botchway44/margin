# C-269: the fenced shell starts in the chat's own folder (built: `store/src/chatstore/shell_start.py`)

Status: built as proposed (a workspace chat with no folder of its own whose attached folders exclude the open folder starts in `work/`; a stored folder that is gone starts in `work/`, never the open folder). Part of the shell fence ([shell-fence.md](shell-fence.md), S7 follow-up from the Opus review of #481).

## The problem

The page decides where a chat's tools work: `cwdFor()` returns the chat's own `cwd`, else its chat folder. The fenced shell ignores that: the `/api/shell/*` handler in `server.py` passes `opened = workspace.current()` (the ONE open folder), and `shell_routes.prepare` starts the command there and makes it writable. In a chat whose own folder differs (older chats, moved chats, a per-chat folder) a command starts in, and can write to, the open folder with no card, while the page judged it against the chat's own folder.

## What helps

The store already reads the chat's folder (`store.get_many("conversations", [conv])[0]["cwd"]`), and `fence_scope` already refuses unsafe folders (home, data folder, links, FIFOs), so a record's `cwd` gets the same checks.

## Proposal (one small PR)

1. In the shell handler choose `opened` from the store, never the request body (page-controlled): the record's `cwd` for `x-conversation-id` when safe and existing; else `workspace.current()` only when the chat has no `cwd` AND is in the open folder's workspace; else none (starts in the chat's `work/`).
2. The page's quick check already uses the chat's folder, so page and fence agree; no page change.
3. `GET /api/shell/*` unchanged; start folder none means `work/` as for a new chat.

## Tests (first, red)

Own `cwd` differing from the open folder: starts there, a write in the open folder is refused. No `cwd`: unchanged when the workspace matches, `work/` otherwise. A body naming a folder cannot change the start. `cwd` that is a link, home, the data folder or missing: refused or ignored like `fence_scope`. Mutations: read `cwd` from the body; skip the record; skip the safety check.

## Questions for the maintainer (built as proposed)

1. A chat with no `cwd` in a different workspace than the open folder: `work/` (proposed) or keep the open folder (today)?
2. A stored `cwd` that no longer exists: tell the person or fall back to `work/` silently (proposed, with a line in the output)?

Not in this plan: background-command routes (S10) share `prepare` and get the same fix in the same PR.
