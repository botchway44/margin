# Chat paging (C-106)

Owner, 2026-12-08: "we are not paginating things; either lazy load or real pagination, we cannot just show everything." A long chat must not load and draw every message.

## What the store offers

`GET /api/conversations/<id>/messages?limit=50&cursor=<opaque>&through=<message id>`

- It walks the chat's CURRENT path from the leaf upward (the leaf is the chat's `currNode`; with none, the newest message), reading one row per step by primary key. It never reads the other branches' messages, and never the whole chat.
- Answer: `{items, nextCursor, hasMore, leaf, siblings, system}`.
  - `items`: the page, oldest first (same order the chat shows). The root marker is never returned.
  - `nextCursor`: the id of the next older path message, wrapped like every other cursor (`pager.py`). A new message at the leaf never moves it, so a cursor walk reaches the start exactly once.
  - `siblings`: for each item whose parent has more than one child, `{siblingIds: [leaf of each sibling], currentIndex, total}`. The leaf of a sibling is found by following its last child, like `findLeafNode`. Items with no siblings are left out.
  - `system`: the path's system prompt message, on the first page only (it sits at the far top, so the page that holds it may never load, and the form needs to know it exists).
- `through=<id>`: keep reading older until that message is in the answer (search jump). An id that is not on the current path is a 400 with a plain message.
- `limit` is cut to 200; below 1, a bad cursor, or a cursor from another chat is a 400; a missing chat is a 404. A call to the old `POST /api/messages/query` still works.

## What the page does

- Opening a chat reads the newest page (50) and lands at the bottom. `conversationsStore.activeMessages` is the loaded WINDOW of the path (newest end), not the whole path.
- Scrolling near the top loads the next older page: skeleton rows sit above the first message while it comes, and the scroll position is kept (the height the new rows added is added to `scrollTop`), so nothing jumps. "Load earlier messages" is a button too, for the keyboard and reduced motion (same rule as `InfiniteSentinel`).
- Two loads at once share one request; an answer that arrives after the chat changed is dropped (generation, as in `InfiniteList`).
- Search jump / "show this message": `conversationsStore.loadThrough(id)` asks `through=`; a message already in the window loads nothing.
- Branch switch, regenerate, edit and delete reload the newest page (at least as many messages as the window held, up to 200), then the person is where the action happened (bottom).
- Streaming writes into the newest message in the window, as before.

## Consumers of "all messages" found, and what each does

See the PR body; the table is kept there so it does not go stale. The rule: anything that RENDERS or decides what the person sees uses the window; anything that builds what the MODEL reads (send, regenerate, edit, compaction, Continue, notebook sync) reads the full chat at the moment of the action, never from what is rendered; export reads from the store on purpose.
