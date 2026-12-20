# Chat paging (C-106)

Maintainer, 2026-12-08: "we are not paginating things; either lazy load or real pagination, we cannot just show everything." A long chat must not load and draw every message.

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

## Follow-ups (not fixed here, with the reason)

- Cumulative read/output token totals still read `activeMessages` (the window), so they grow as older pages load; the gauge dial is right because it uses the newest assistant message's timings. The proper fix is store-side totals for the path; it needs its own design. Since C-243 the Context tab, `canCompact` (the button and the form), a summary's "size before", the media gallery and pin-as-we-go read `conversationsStore.branchForCounts`: the window plus the older part of the branch, which is read ONCE when a chat opens or its branch changes (`branch-above.svelte.ts`). It is for counting, never for drawing.
- A branch switch (`navigateToSibling`), a send and a compaction read the whole chat at the moment of the action (they need the tree). That is an action cost, not a render cost; since C-243 a send reads it once (the size check and the request share it) and a compaction reads it twice before it returns (the source and the whole branch), then the pre-encode and sometimes the size stamp read again: 3 to 4 reads against about 7 before. A branch switch still loading is superseded by anything that changes the window by hand (add, remove, cut), and a sibling refresh no longer cancels a jump above the window.
- Sibling leaf lookup follows the last child of each sibling; a very long sibling branch costs one read per message.
- Finding the system prompt on the first page is one pass over the chat's index entries (`root_message_id`); it is not counted in `rowsRead`.
- There is no "find in chat" box today. `goToMessage` (a pin's "go to message") is the one jump, and it now loads through.

## The window is for drawing only

`conversationsStore.activeMessages` is the window drawn on screen. Anything that builds what the MODEL reads, or what is stored for good, uses `conversationsStore.activePath()`: the whole current branch (one read of the chat when something is above the window; none when the window holds it all), with the window's own copy of any message it holds (a streaming reply is not in the database yet). Used by: send (the request, the pin note, the auto-compaction check and its size estimate), Continue, compaction (its source, the earlier notes, the episode count, the size before, the size estimate after), add system prompt (finding the first question to hang under it), and the files a chat wrote for a folder transfer. Reply regeneration with branching, agentic next turn, delete and the branch switch read the whole chat themselves. The unused `regenerateMessage` and `updateMessage` flows (no caller) were removed, since the window broke them and nothing used them.

The remaining readers of `activeMessages` only look at the newest messages or only draw (see the PR body for each verdict).
