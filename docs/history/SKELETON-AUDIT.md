# Skeleton audit (C-71, 2026-12-08)

Maintainer: "do the skeleton loader, i dont see where it is so please work on these".

## Why the maintainer saw none

1. **No minimum display.** The Scheduled, Updates, Home, Systems and Task pages did have skeletons, but the store is on this Mac and answers in 10 to 30 ms. The skeleton was removed in the same frame data arrived, so it lasted one or two frames. Nothing held it.
2. **Data already held.** The Updates list is fetched when the app starts (`updatesStore.start()`), so opening Updates shows data at once. That is correct, but it means the one page with a skeleton never showed it.
3. **Screens with no skeleton at all.** Settings (Summaries, Sandbox, Connectors) printed the words "Loading..."; the side panel Files and Tasks lists were blank, then popped in; Logs and a file viewer printed "Loading..."; opening a chat showed the old chat or a blank page; Models said "No models yet" before the list arrived (an empty flash); the model picker, Systems rows and the folder search used spinners or the words "Checking...", "Searching..."; the new-chat greeting and Recent activity appeared from nothing and moved the page.
4. **No timeout, no error.** Several screens stayed on a skeleton or on "Loading..." for ever if the store did not answer.

## What was built (one place each)

| Piece | File |
|---|---|
| State machine: loading, ready, empty or error. Skeleton on first load only, held 150 ms, 15 s into the error, never "empty" before the first answer | `utils/load-gate.ts` (plain TypeScript, clock injected) and `utils/load-gate.svelte.ts` (the rune) |
| Wrapper for a screen that waits (`Loadable`) | `components/app/misc/Loadable.svelte` |
| Error with Retry and a way back to Home | `components/app/misc/LoadError.svelte` |
| Skeleton shapes | `SkeletonBlock` (existing), `SkeletonRows`, `SkeletonText`, `SkeletonCard` |
| Last Home snapshot kept across pages, so the next page shows content at once | `services/home-cache.ts` |
| Chat being opened | `stores/opening-chat.svelte.ts`, `ChatMessagesSkeleton.svelte` |
| Guard test: no "Loading..." words, no hand-rolled skeleton lists | `tests/unit/skeleton-guard.test.ts` |

## Screen by screen

| Screen | Where | Showed while loading before | Shows now |
|---|---|---|---|
| Home greeting and counts | `HomeBrief`, `HomeOverview` | skeleton for one frame | skeleton line (two lines on a phone), held 150 ms, error with Retry after 15 s |
| Home For you, Catch up | `HomeForYou`, `HomeTopics` | skeleton for one frame | `SkeletonRows` and `SkeletonCard` sized to the real rows |
| Home folds (list, scheduled, files, chats) | `HomeOverview` | "Nothing on my list", "No chats yet" before data (empty flash) | skeleton rows until loaded |
| Home Systems row | `HomeSystemsRow` | the words "Checking..." | skeleton bar |
| New-chat greeting line | `HomeGreeting` | nothing, then the page moved | fixed slot with a skeleton |
| New-chat Recent activity | `HomeRecentActivity` | nothing, then the page moved | three skeleton cards, cached after the first look |
| Sidebar recents | `SidebarNavigationConversationList` | "No conversations yet" flash | skeleton rows (`SkeletonRows`) until the first page; a failed first page shows an error with Retry (`sidebar-error`), not "empty" |
| Chat page opening a conversation | `ChatScreen`, `chat/[id]/+page` | old chat or blank | message skeletons; 15 s error with Retry and Go to Home |
| Run chat page | same chat page | same | same |
| Search page and dialog | `routes/search`, `DialogSearch` | both sections wait on the store; a section header shows the shared "Searching" spinner and the end shows skeleton rows (one shared state, `hooks/conversation-search.svelte.ts`) | handled by C-94 |
| Updates | `UpdatesList` | skeleton (one frame) | `createLoadGate` (minimum display, 15 s into `LoadError` with Retry and a way back) |
| Scheduled list | `ScheduledList` | skeleton (one frame) | gate: held, 15 s error, card height matches |
| Scheduled detail | `ScheduledJobDetail` | skeleton (one frame) | gate and `SkeletonRows` |
| Scheduled runs tab, Runs | `RunsTab`, run history | skeleton | shared `SkeletonRows` (pagination itself stays in `InfiniteList`/`InfiniteSentinel`) |
| Access tab | `AccessTab` | skeleton and error with Retry already | unchanged |
| Task page | `TaskDetail` | skeleton (one frame) | gate, error with Retry |
| Settings: Summaries, Sandbox, Connectors | `SettingsChat*Tab` | the words "Loading...", error text with no Retry | `Loadable`: skeleton, error with Retry |
| Browser sign-ins page (`/signins`) | `signins/SignInsList` (was `SettingsChatBrowserLogins`) | blank | skeleton rows, shared `Loadable` |
| Settings: Search engine | `SettingsChatSearchEngine` | "Checking..." | skeleton bar |
| Settings: MCP servers | `SettingsMcpServers` | card skeletons already | unchanged |
| Settings: Data, Voice, Tools | various | nothing loads from the store | n/a |
| Models page | `routes/models`, `ModelsManager` | "No models yet" flash, no error | skeleton rows, error with Retry; "No models yet" only after the first answer |
| Model picker in the chat form | `ModelsSelector` | spinner and "Loading models..." | skeleton chip |
| Models Discover | `ModelsDiscover*` | skeletons already | unchanged |
| Systems page | `SystemsPage`, `SystemsWatcherRow` | skeleton (one frame) | `Loadable` (the page shows "store is down" as content, so a down store is not an error here) |
| Systems rows "Checking..." | `SystemsPanel` (5 places) | words, when the status call returns nothing | logged: C-94 edits the same lines, so changed there. Listed in the guard test as known. |
| Side panel Files and Tasks | `SidePanel` | blank | `Loadable` with skeleton rows, cached after the first look |
| File viewer | `FileViewer` | "Loading..." and a wrong message on failure | skeleton text, error with Retry |
| Logs | `LogsView` | "Loading..." | skeleton text, error with Retry |
| Browser tab list | `BrowserPeek` | "Loading..." | skeleton rows |
| Folder search (working directory picker) | `ChatFormCurrentWorkingDirectoryResultsList` | "Searching..." | skeleton rows |
| Connecting to the model server | `ServerLoadingSplash` | pulsing icon and "Connecting to Server" | chat-shaped skeleton and the one status line |
| Notes and artifacts | Home "Made for you", side panel Files | see above | see above |

Not changed on purpose: "Searching..." inside tool-call blocks and "Loading model..." on a model's own Load button. They describe a live action of the model, not data on its way to a list.

## Known limits

- `loadConversation` returns false for both "not found" and "store down", so a store that answers with a fast failure still shows "That chat is no longer here". The stalled case (no answer) gets the error with Retry. Fixing the first needs the conversations store (C-94's file).
- Skeleton heights are matched to the real rows at 1440 and 390 for the seeded data. Rows whose text wraps differently will differ by their own text, not by the skeleton.
