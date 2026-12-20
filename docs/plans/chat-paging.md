# Chat paging (C-106)

Maintainer, 2026-12-08: "we are not paginating things; either lazy load or real pagination, we cannot just show everything." A long chat must not load and draw every message.

## What the store offers

`GET /api/conversations/<id>/messages?limit=50&cursor=<opaque>&through=<message id>`

- Walks the chat's CURRENT path from the leaf up (`currNode`, else newest message), one row per step by primary key; never other branches, never the whole chat.
- Answer `{items, nextCursor, hasMore, leaf, siblings, system}`: `items` oldest first (no root marker); `nextCursor` is the next older path message id, wrapped like every cursor (`pager.py`), unmoved by new leaf messages; `siblings` for items whose parent has several children (`{siblingIds, currentIndex, total}`, leaf found by following the last child); `system` is the path's system prompt, first page only.
- `through=<id>`: read older until that message is in (search jump); an id off the current path is 400.
- `limit` capped at 200; below 1, a bad cursor or another chat's cursor is 400; missing chat 404. Old `POST /api/messages/query` still works.

## What the page does

- Opening a chat reads the newest page (50) and lands at the bottom. `conversationsStore.activeMessages` is the loaded WINDOW (newest end), not the whole path.
- Scrolling near the top loads the next older page, with skeleton rows above and scroll position kept. "Load earlier messages" is also a button (keyboard, reduced motion, as `InfiniteSentinel`).
- Two loads share one request; an answer after a chat change is dropped (generation, as `InfiniteList`).
- Search jump: `conversationsStore.loadThrough(id)`; a message already in the window loads nothing.
- Branch switch, regenerate, edit, delete reload the newest page (at least the window's size, up to 200); the person is at the bottom.
- Streaming writes into the newest message in the window.

## Follow-ups (not fixed here, with the reason)

- Cumulative token totals still read `activeMessages`, so they grow as older pages load (the gauge dial is right: it uses the newest assistant message). The fix is store-side path totals and needs its own design. Since C-243 the Context tab, `canCompact`, a summary's "size before", the media gallery and pin-as-we-go read `conversationsStore.branchForCounts` (window plus the older branch, read ONCE per open or branch change, `branch-above.svelte.ts`): for counting, never drawing.
- A branch switch, send and compaction read the whole chat at the action (an action cost, not render cost). Since C-243 a send reads it once; a compaction 3 to 4 times (was ~7). A branch switch still loading is superseded by anything that changes the window by hand.
- Sibling leaf lookup costs one read per message on a very long sibling branch.
- Finding the system prompt is one pass over index entries (`root_message_id`), not counted in `rowsRead`.
- No "find in chat" box; `goToMessage` (a pin's "go to message") is the one jump and loads through.

## The window is for drawing only

`activeMessages` is what is drawn. Anything that builds what the MODEL reads, or is stored for good, uses `conversationsStore.activePath()`: the whole current branch (one read when something is above the window), with the window's own copy of any message it holds (a streaming reply is not in the database yet). Used by: send (request, pin note, auto-compaction check and estimate), Continue, compaction (source, earlier notes, episode count, sizes), add system prompt, files a chat wrote for a folder transfer. Reply regeneration with branching, agentic next turn, delete and branch switch read the whole chat themselves. The unused `regenerateMessage` and `updateMessage` flows were removed (the window broke them). Remaining `activeMessages` readers only look at the newest messages or draw.
