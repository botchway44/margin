# Skeleton audit (C-71, 2026-12-08)

Maintainer: "do the skeleton loader, i dont see where it is so please work on these".

## Why the maintainer saw none

1. **No minimum display.** Several pages had skeletons, but the store is local and answers in 10 to 30 ms, so the skeleton lasted one or two frames.
2. **Data already held.** Updates is fetched at app start, so its skeleton never showed. That is correct.
3. **Screens with no skeleton.** Settings tabs, side panel Files and Tasks, Logs, file viewer, opening a chat, Models (an empty flash), model picker, Systems rows, folder search and the new-chat greeting used "Loading...", spinners, blanks or popped in.
4. **No timeout, no error.** Several screens stayed on a skeleton or "Loading..." for ever if the store did not answer.

## What was built

- State machine: loading, ready, empty or error. Skeleton on first load only, held 150 ms, error after 15 s, never "empty" before the first answer: `utils/load-gate.ts` (clock injected) and `load-gate.svelte.ts`.
- `Loadable` (wrapper), `LoadError` (Retry and a way back to Home), skeletons `SkeletonBlock`, `SkeletonRows`, `SkeletonText`, `SkeletonCard`.
- `services/home-cache.ts` keeps the last Home snapshot so the next visit shows content at once. `stores/opening-chat.svelte.ts` and `ChatMessagesSkeleton.svelte` cover a chat being opened.
- Guard test `tests/unit/skeleton-guard.test.ts`: no "Loading..." words, no hand-rolled skeleton lists.

## Screen by screen

Every list or page above now uses the gate and a skeleton sized to its real rows, with an error plus Retry after 15 s: Home (greeting, For you, Catch up, folds, Systems row), new-chat greeting and Recent activity, sidebar recents (a failed first page shows an error, not "empty"), chat and run-chat pages, Updates, Scheduled list, detail and Runs tab, Task page, Settings (Summaries, Sandbox, Connectors, Search engine), `/signins`, Models page ("No models yet" only after the first answer), model picker, Systems page (a down store is content there, not an error), side panel Files and Tasks, file viewer, Logs, browser tab list, folder search, and the model-server splash. The search page and dialog are handled by C-94.

Unchanged: Access tab, MCP servers and Models Discover (already had skeletons); Settings Data, Voice and Tools (nothing loads). Systems rows "Checking..." (`SystemsPanel`, 5 places) are logged and listed in the guard test as known, because C-94 edits the same lines.

Not changed on purpose: "Searching..." inside tool-call blocks and "Loading model..." on a model's Load button. They describe a live action, not data on its way to a list.

## Known limits

- `loadConversation` returns false for both "not found" and "store down", so a fast failure still shows "That chat is no longer here". Only the no-answer case gets the error with Retry. Fixing it needs the conversations store (C-94's file).
- Skeleton heights are matched to real rows at 1440 and 390 for the seeded data; rows that wrap differently will differ by their own text.
