# Chat status line: always say what the chat is doing now

Board C-363 (issue 746). Risk: NORMAL (UI plus one small page-side signal; no store, auth or money change). One builder slice.

Owner, 2026-12-14: "sometimes it feels like nothing is processing nor working and we are just waiting" (screenshot: tools done, only a shimmer and the Stop button).

Paths: `UI/` = `ui/apps/chat/src/lib/`.

## 1. What is wrong today

- The reply already has ONE status row, drawn where the next row will land so nothing jumps: `UI/components/app/chat/ChatMessages/ChatMessage/ChatMessageAssistant/ChatMessageAssistantProcessingInfo.svelte` (one shimmer span), placed by `ChatMessageAgentTrace.svelte:424` and `ChatMessageAssistantResponse.svelte:92`. When the trace ends in a group of calls, the group title carries it instead (`ChatMessageAgentTrace.svelte:253,362`).
- Its words come from `ChatMessageAssistant.svelte:92-101`: model load %, else `Processing 40% (ETA: 3s)`, else `getProcessingMessage()` (`UI/hooks/use-processing-state.svelte.ts:103`), which falls back to `REPLY_STATUS_FALLBACK = 'Processing...'` (`UI/constants/tool-call-phrasing.constants.ts:20`).
- So the gap after a tool ends, while the next request waits for its first token, reads "Processing..." with no clock. The group's timer (`ChatMessageToolCallGroup.svelte:75`) counts the whole loop, so it does not say "this wait is new". That is the frozen look.
- Running tools are fine: the running row has its live title ("Reading package.json") and its own timer (`ToolCallBlock.svelte:142`, `ToolCallElapsed.svelte`). Thinking shows in the reasoning block. Permission and continue cards show themselves. The status row already hides for all of these (`UI/utils/agentic.ts:636 showsReplyStatus`, `ChatMessageAgentTrace.svelte:244`). Keep that.

## 2. The states and their words (one short line)

A pure function `replyStatus(input) -> { kind, words }` in a new `UI/utils/reply-status.ts`. The seconds are added by the component, never by the words.

| kind | when | words |
|---|---|---|
| `loading-model` | router model load in progress | `Loading the model 40%` (existing `modelLoadProgressText`, `UI/utils/progress.ts:40`) |
| `waiting` | request sent, no prompt progress and no token yet | `Waiting for the model` |
| `reading` | prompt progress known, first request of the reply | `Reading your message 40%` |
| `reading` | prompt progress known, a later turn (after tools) | `Reading the results 40%` |
| `scheduled` | live scheduled run seen from its chat | `Working on it` (unchanged; no clock, the page has no phase signal for it) |

No ETA in the line (it jumps around); percent only. `REPLY_STATUS_FALLBACK` becomes `Waiting for the model`. The line shows as: words, then `· 12 s` once the wait passes 2 s (quick replies never flash a number), formatted with the existing `formatElapsedTime`.

## 3. What feeds it (one small new signal)

Everything above exists except "when did THIS model request leave". Add it once, where every request already passes and is already timed for Model activity:
- `UI/stores/chat/activity.svelte.ts`: a `SvelteMap` `requestStartedAt` with `markRequest(convId)` and `requestStartedAt(convId)`; cleared in `localEnded` (line 82) nothing else in that store changes.
- `UI/services/chat.service.ts:1347`, next to `createWaitProbe`: `if (conversationId) chatActivityStore.markRequest(conversationId)`. This covers the plain send, continue, and every agentic turn (the loop's inference client calls this, `UI/stores/agentic/index.svelte.ts:1527`).
- Turn number for "your message" vs "the results": `agenticStore.getCurrentTurn(convId)` (`index.svelte.ts:364`); 0 or 1 = first.
The clock is `useNow(() => isLive)` (`UI/hooks/use-now.svelte.ts`), ticking once a second only while the line shows.

## 4. Where it sits

The same one place it sits today: the existing status row, or the closing group's title. No new row, no composer change, nothing added near Stop (crowded at 390). When the group carries the status, its trailing slot shows the phase clock instead of the loop clock; the loop clock returns when the next row lands. Fixed line height and `tabular-nums` so ticking never moves anything.

## 5. Accessibility and motion

- The visible line has `aria-hidden` on the seconds. A separate `sr-only` `role="status" aria-live="polite"` span holds ONLY the words, so a screen reader hears "Waiting for the model" once per state change, never every second.
- Reduced motion: the shimmer already stops (`ui/apps/chat/src/app.css:357`). The number changing once a second is text, not motion; keep it.

## 6. Files to touch

`UI/utils/reply-status.ts` (new), `UI/stores/chat/activity.svelte.ts`, `UI/services/chat.service.ts:1347`, `ChatMessageAssistant.svelte:92-101` (use `replyStatus`, pass `since`), `ChatMessageAssistantProcessingInfo.svelte` (props `words`, `since`; clock; live region; `data-testid="reply-status"`, `data-state={kind}`, `data-seconds`), `ChatMessageAgentTrace.svelte:362,425` and `ChatMessageAssistantResponse.svelte:92` (pass `since`), `ChatMessageToolCallGroup.svelte:75` (phase clock while it carries the status), `tool-call-phrasing.constants.ts:20`. `getProcessingMessage` had no other reader once the status used `replyStatus`, so it was removed (built); `getPromptProgressText` stays for the compaction row, and a new `getPromptProgressPercent` feeds the line.

## 7. Tests

- Unit `ui/apps/chat/tests/unit/reply-status.test.ts`: the table in section 2 row by row (load beats progress, turn 1 vs turn 3, no progress = waiting, scheduled); `markRequest` sets, a second call resets, `localEnded` clears.
- ONE real-Electron e2e `desktop/test/chat-status-line.mjs` on `helpers/stack-scripted.mjs`, at 1440, 1024, 768, 390. Script `/v1/chat/completions` with `page.route`: turn 1 is held 3 s then returns a `browser_get_datetime` call; turn 2 is held 3 s then answers. Assert STATE, not text: `[data-testid=reply-status]` has `data-state="waiting"` and `data-seconds` rises to 2 or more in turn 1; after the tool it is `waiting` again with `data-seconds` back under 2, then rises; the line's bounding box top is the same across two ticks; the live region's text is the same across two ticks; it is gone once the answer streams; no horizontal overflow at each width. Run it green against a production build and report the numbers.

## 8. Not in this slice

Scheduled and background runs (they keep "Working on it"); any store or harness change; a stall warning ("this is taking longer than usual").
