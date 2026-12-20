# @ggml-org/llama-harness

Llama Harness, the agentic loop of Llama Chat, as a package: it streams a turn, runs the tools the model called, gives it the results, and repeats until the model answers without a tool call. Headless TypeScript with no UI, DOM or dependencies, so the same loop runs in a browser, Node and a worker. It lives at `ui/lib/harness` and talks to llama-server's `/v1/chat/completions`, reading the timings and prompt progress llama-server adds.

## Use

```ts
import { createHarness, createOpenAIClient, type Tool } from "@ggml-org/llama-harness";

const harness = createHarness(createOpenAIClient({ baseUrl: "http://localhost:8080" }));

const getTime: Tool = {
  definition: {
    type: "function",
    function: { name: "get_time", description: "The current time", parameters: { type: "object", properties: {} } },
  },
  execute: async () => ({ content: new Date().toISOString() }),
};

for await (const event of harness.run([{ role: "user", content: "What time is it?" }], [getTime])) {
  if (event.type === "text") process.stdout.write(event.delta);
}
```

## The contract

`interface Harness { run(messages, tools, signal?, options?): AsyncIterable<HarnessEvent>; }`

- **Messages and tools** use the OpenAI shapes. A tool is its definition plus an `execute` function.
- **Events:** `turn_start`, `text`, `reasoning`, `tool_call_delta`, `timings`, `model`, `completion_id`, `message`, `tool_call`, `tool_update` (a streaming tool's output so far), `tool_result`, `turn_end`, and last `done` or `error`. `run` never throws.
- **The loop waits for you:** it does not go on until you ask for the next event, so you can store each message before the next step runs.
- **It keeps nothing:** no conversation state or storage; the app owns the history and passes it in.
- **Stopping:** `signal` stops at once. `options.interrupted` ends the run at the next safe point (e.g. the user sent a new message). `options.toolTimeoutMs` limits each tool call (default 120 s): a tool that ignores the signal is left behind, the model gets an error result and the run goes on. A stopped run gives every call without a result a closing error result. `context.pauseTimeout()` stops a call's clock while it waits for the person. `options.maxTurns` with `options.onTurnLimit` asks before going past a turn limit.

An app can put another loop behind the same `Harness` interface; what sits above the loop (the tools, and anything wrapped around `execute`, such as a permission prompt) is the same for every loop.

## Traces

A run's steps also read as an agent trace, in plain words. This is headless too.

```ts
import { createTracePhraser, formatToolCallLine, groupToolCallRuns } from "@ggml-org/llama-harness";

const { describeToolCall, summarizeToolCalls, describeToolActivity } = createTracePhraser();

formatToolCallLine(describeToolCall("read_file", '{"path":"src/app.ts"}'));  // "Read app.ts"
summarizeToolCalls(steps);                                                    // "Ran 3 commands, read 2 files"
describeToolActivity(steps, true);                                            // "Running npm test", or "Thinking"
```

- **Steps** are anything with a `type` from `TraceStepType` (text, reasoning, or a tool call that is done, pending or streaming) plus the call's name and arguments.
- **Phrasing** knows llama-server's built-in tools. An app adds its own with `resolvers` (a function per tool or family) and `phrasings` (a table by name); any other tool reads as "Used <tool>" with its main argument. A call whose arguments carry `description` shows the model's own words.
- **Streaming:** arguments are read while they stream (`parsePartialJsonArgs`); arguments that hold whole files are read for their path only (`extractToolArgString`).
- **Grouping:** `groupToolCallRuns` folds calls and the reasoning around them into one row, up to the next text.

## What the app keeps

Llama Chat (`ui/apps/chat`) is the first app on it. Its agentic store gives the harness an inference client (its own chat service: servers, settings, resuming a stream), the tools (built-in, llama-server and MCP, each behind the permission gate), and storage (it turns events into messages in its database).

## Develop

```sh
npm ci
npm run check     # type check
npm test          # unit tests
npm run prepack   # build dist/ and lint the package
```

Llama Chat does not need a build of this package: it compiles `src/` directly, through the `@ggml-org/llama-harness` alias in its `vite.config.ts`.
