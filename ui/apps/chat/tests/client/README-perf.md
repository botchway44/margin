# Agentic thread perf harness

Two tiers, both reusing the existing vitest projects (see `vite.config.ts`).

## Tier 1: `agentic-stream.perf.svelte.test.ts` (project `client`, real Chromium)

Mounts `ChatMessageAgentTrace` and replays a stream, replacing the message object on each chunk as the real pipeline does (`chat.svelte.ts` `updateStreamingUI()` per SSE chunk, then `conversations.svelte.ts` `updateMessageAtIndex` doing `{ ...old, ...updates }`). That new object identity is what is under test: it cascades through `deriveAgenticSections` (fresh `AgenticSection` objects) into every tool-call block, completed ones included.

```
npx vitest --project=client --run tests/client/agentic-stream.perf.svelte.test.ts
```

Reading the output:

- `mean` / `p95` / `max`: the synchronous window per token (prop write, `await tick()`, then a forced `offsetHeight` read so style and layout count).
- `sync`: the sum of those windows. This is the number to optimize.
- `wall`: the whole run, including work `MarkdownContent` defers to `requestAnimationFrame`. It has a ~16.7ms/token idle floor (the harness yields a frame per iteration), so compare `wall` across fixtures, never against `sync`.

The point is the scaling curve, not any single number:

| Knob | Reads on |
| --- | --- |
| `priorToolCalls` (0/1/5/20) | reactive fan-out: flat means none, linear confirms it |
| `toolResultBytes` | whole-blob string scans (`extractSearchResults`, `parseToolResultWithMedia`, `classifyToolResult`) |
| `editFileEdits` | `computeLineDiff`, the O(m*n) LCS |
| `openCodeFence` | `hljs.highlightAuto` on partial code |

There are deliberately no hard assertions: CI timing is noisy and the value is the before/after delta. Caveat: this measures one message's subtree; in the real app `ChatMessages.svelte` rebuilds its whole `displayMessages` list per token, so multiply by the number of rendered messages.

## Tier 2: `../unit/agentic-hotpath.bench.ts` (project `unit`, node)

Per-call costs for the pure functions the curve implicates.

```
npx vitest bench --project=unit --run tests/unit/agentic-hotpath.bench.ts
```
