# Chat status line: always say what the chat is doing now

Board C-363 (issue 746). Risk: NORMAL (UI plus one small page-side signal). One builder slice.

Owner, 2026-12-14: "sometimes it feels like nothing is processing nor working and we are just waiting" (tools done, only a shimmer and Stop).

## 1. What is wrong today

The reply has one status row (`ChatMessageAssistantProcessingInfo.svelte`), or the closing tool group's title carries it. After a tool ends, while the next request waits for its first token, it reads "Processing..." with no clock. The group timer counts the whole loop, so the new wait looks frozen. Running tools, thinking, and permission cards already show themselves and hide the status row. Keep that.

## 2. The states and their words

A pure function `replyStatus(input) -> { kind, words }` in `UI/utils/reply-status.ts`. The component adds the seconds.

| kind | when | words |
|---|---|---|
| `loading-model` | router model load | `Loading the model 40%` |
| `waiting` | request sent, no progress, no token | `Waiting for the model` |
| `reading` | prompt progress, first request | `Reading your message 40%` |
| `reading` | prompt progress, later turn | `Reading the results 40%` |
| `scheduled` | scheduled run seen from its chat | `Working on it` (no clock) |

Percent only, no ETA (it jumps). `REPLY_STATUS_FALLBACK` becomes `Waiting for the model`. Then `· 12 s` once the wait passes 2 s.

## 3. What feeds it

One new signal, "when did THIS model request leave": `markRequest(convId)` and `requestStartedAt(convId)` in `chat/activity.svelte.ts` (cleared in `localEnded`), called in `chat.service.ts` next to `createWaitProbe`. It covers send, continue and every agentic turn. Turn number comes from `agenticStore.getCurrentTurn` (0 or 1 = first). The clock is `useNow(() => isLive)`, ticking only while the line shows.

## 4. Where it sits

Same place as today (status row, or the closing group's title, whose trailing slot then shows the phase clock). No new row, nothing near Stop. Fixed line height and `tabular-nums`.

## 5. Accessibility and motion

Seconds are `aria-hidden`; a separate `sr-only` `role="status" aria-live="polite"` span holds only the words, so it is read once per state change. The seconds ticking is text, not motion; keep it under reduced motion.

## 6. Files to touch

`reply-status.ts` (new), `activity.svelte.ts`, `chat.service.ts`, `ChatMessageAssistant.svelte`, `ChatMessageAssistantProcessingInfo.svelte` (props `words`, `since`; `data-testid="reply-status"`, `data-state`, `data-seconds`), `ChatMessageAgentTrace.svelte`, `ChatMessageAssistantResponse.svelte`, `ChatMessageToolCallGroup.svelte`, `tool-call-phrasing.constants.ts`. Built: `getProcessingMessage` removed; `getPromptProgressText` stays for the compaction row; new `getPromptProgressPercent`.

## 7. Tests

Unit `reply-status.test.ts`: the table above, plus `markRequest` set, reset, clear. One real-Electron e2e `desktop/test/chat-status-line.mjs` (scripted stack) at 1440, 1024, 768, 390: turn 1 held 3 s then a tool call, turn 2 held 3 s then answers. Assert state: `data-state="waiting"`, `data-seconds` rises, resets after the tool, box top stable, live-region text stable, gone once the answer streams, no overflow. Run green on a production build.

## 8. Not in this slice

Scheduled and background runs; any store or harness change; a stall warning.
