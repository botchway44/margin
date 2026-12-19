// C-468 slice A: ONE step jumps past every compaction trigger ("This chat is too long: request 80922 exceeds 65536").
// Diagnosis tests only: they drive the real pieces (MidRunCompactor, finalizeRequest/fitRequest, calibrateFromReply, shrinkAfterOverflow, fitForSummary)
// in the order the CLI's inference loop uses them, against a scripted "server" that counts tokens by its own scale and refuses a request over its window.
// A test that fails on main TODAY is marked `it.fails` through KNOWN_RED, naming the slice that fixes it (B cap one tool result, C real prompt_tokens
// trigger, D chunked summary, G continuation / Off-safe fit); that slice flips it to a plain `it` by deleting its KNOWN_RED line.
import { beforeEach, describe, expect, it } from "vitest";
import { calibrateFromReply } from "../src/calibration.js";
import { estimateRequestTokens, fitForSummary, resetTrimMemory } from "../src/context-fit.js";
import { MessageRole } from "../src/enums.js";
import { MidRunCompactor } from "../src/midrun-compaction.js";
import { MAX_OVERFLOW_RETRIES, readOverflow, retryTarget, shrinkAfterOverflow } from "../src/overflow-recovery.js";
import { finalizeRequest } from "../src/request/normalize.js";
import type { ChatBodyMessage, ChatBodyTool } from "../src/request/types.js";
import { resetTokenScale, tokenScale } from "../src/token-scale.js";
import type { ApiChatMessageData } from "../src/types.js";

const WINDOW = 65_536;
const SUMMARY_WINDOW = 32_768;
const CHARS_PER_TOKEN = 3.5;
const TOOL_TOKENS = 1500;
const REQUEST_SHARE = 0.85;
const TOOLS: ChatBodyTool[] = [{ function: { description: "d".repeat(Math.round(TOOL_TOKENS * CHARS_PER_TOKEN) - 60), name: "read_file" }, type: "function" }];

interface Mode {
  label: string;
  settings: { compactionAuto: boolean; compactionAutoAt?: string };
  /** the share of the window where the mid-run compactor fires; null = automatic compaction Off */
  fraction: number | null;
}

const MODES: Mode[] = [
  { fraction: null, label: "off", settings: { compactionAuto: false } },
  { fraction: 0.6, label: "60", settings: { compactionAuto: true, compactionAutoAt: "60" } },
  { fraction: 0.7, label: "70", settings: { compactionAuto: true, compactionAutoAt: "70" } },
  { fraction: 0.8, label: "80", settings: { compactionAuto: true, compactionAutoAt: "80" } },
];

const tokensToChars = (tokens: number): number => Math.round(tokens * CHARS_PER_TOKEN);
const step = (id: string, result: string, reasoning?: string): ApiChatMessageData[] => [
  { content: "", reasoning_content: reasoning, role: MessageRole.ASSISTANT, tool_calls: [{ function: { arguments: JSON.stringify({ path: `/repo/${id}.ts` }), name: "read_file" }, id, type: "function" }] },
  { content: result, role: MessageRole.TOOL, tool_call_id: id },
];

/** A run that has read files of `stepTokens` each until it holds about `fillTokens` (estimated, scale 1). */
function run(fillTokens: number, stepTokens = 2000): ApiChatMessageData[] {
  const messages: ApiChatMessageData[] = [
    { content: "You are a coding assistant.", role: MessageRole.SYSTEM },
    { content: "Fix the bug in the loop.", role: MessageRole.USER },
  ];

  for (let i = 0; messages.length < 2 + Math.round(fillTokens / stepTokens) * 2; i += 1) messages.push(...step(`old${i}`, `${"x".repeat(tokensToChars(stepTokens))}`));

  return messages;
}

/** What the scripted server counts for a body: its own chars-per-token (the estimate's, times `serverScale`). */
function serverCount(body: { messages: ChatBodyMessage[]; tools?: ChatBodyTool[] }, serverScale: number): number {
  let chars = JSON.stringify(body.tools ?? []).length;

  for (const m of body.messages) {
    chars += typeof m.content === "string" ? m.content.length : (m.content ?? []).reduce((n, p) => n + (p.text?.length ?? 0), 0);
    chars += (m.reasoning_content ?? "").length;

    for (const c of m.tool_calls ?? []) chars += (c.function?.name ?? "").length + (c.function?.arguments ?? "").length;
  }

  return Math.ceil((chars / CHARS_PER_TOKEN) * serverScale);
}

interface Outcome {
  /** the server's count of the first request this step sent */
  firstTokens: number;
  /** the server's count of the request it finally accepted (0 when it never did) */
  acceptedTokens: number;
  refusals: number;
  /** the run ended with the dialog "This chat is too long" */
  tooLong: boolean;
  /** every summary call: the messages the compactor asked for, and what reached the summary model after the fit */
  summaries: Array<{ asked: ApiChatMessageData[]; sent: ApiChatMessageData[]; tokens: number }>;
}

/** One model call of the loop, in the order margin-cli's createCliInference does it (prepare, finalize, send, on a refusal summarize + trim, send again). */
async function sendStep(messages: ApiChatMessageData[], mode: Mode, serverScale: number, earlier?: ApiChatMessageData[]): Promise<Outcome> {
  const out: Outcome = { acceptedTokens: 0, firstTokens: 0, refusals: 0, summaries: [], tooLong: false };
  const compactor = new MidRunCompactor({
    enabled: () => mode.fraction !== null,
    extraTokens: () => TOOL_TOKENS,
    summarize: async (asked) => {
      // as margin-cli's createMidRun: the input is fitted to the summary model's input limit (75% of its window) before it is sent
      const sent = fitForSummary(asked, Math.floor(SUMMARY_WINDOW * 0.75));
      const tokens = estimateRequestTokens(sent);

      out.summaries.push({ asked, sent, tokens });

      if (tokens > SUMMARY_WINDOW) throw new Error("the summary model refused: input over its window");

      return "Earlier work: read several files and found nothing wrong yet.";
    },
    threshold: () => mode.fraction ?? 0.7,
    windowTokens: () => WINDOW,
  });

  // `earlier`: the request the run already sent and the server accepted before this step. Its reply taught the scale and the real size, as in the CLI (C-468 slice C)
  if (earlier) {
    const earlierSent = await compactor.prepare("c", earlier);
    const earlierReal = serverCount(finalizeRequest({ messages: earlierSent, options: { stream: true }, settings: mode.settings, tools: TOOLS, windowTokens: WINDOW }), serverScale);
    const timings = { cache_n: 0, prompt_n: earlierReal };

    calibrateFromReply(timings, earlierSent, TOOL_TOKENS);
    compactor.observeReply("c", timings);
  }

  let sentApi = await compactor.prepare("c", messages);

  for (let attempt = 0; ; attempt += 1) {
    const body = finalizeRequest({ messages: sentApi, options: { stream: true }, settings: mode.settings, tools: TOOLS, windowTokens: WINDOW });
    const real = serverCount(body, serverScale);

    if (attempt === 0) out.firstTokens = real;

    if (real <= WINDOW) {
      out.acceptedTokens = real;
      // every accepted reply teaches the scale, as the CLI does
      calibrateFromReply({ cache_n: 0, prompt_n: real }, sentApi, TOOL_TOKENS);
      compactor.observeReply("c", { cache_n: 0, prompt_n: real });

      return out;
    }

    out.refusals += 1;

    const overflow = readOverflow(new Error(`HTTP 400: request (${real} tokens) exceeds the available context size (${WINDOW} tokens), try increasing it`));

    if (!overflow || attempt >= MAX_OVERFLOW_RETRIES) {
      out.tooLong = true;

      return out;
    }

    // margin-cli's shrinkRequest: learn the size, summarize forced (even with auto Off), then trim
    shrinkAfterOverflow(sentApi, overflow, TOOL_TOKENS, attempt + 1);
    const target = retryTarget(overflow.contextTokens, attempt + 1) - TOOL_TOKENS;
    const summarized = await compactor.prepare("c", messages, target);
    const smaller = shrinkAfterOverflow(summarized, overflow, TOOL_TOKENS, attempt + 1) ?? (summarized !== sentApi ? summarized : null);

    if (!smaller) {
      out.tooLong = true;

      return out;
    }

    sentApi = smaller;
  }
}

type Scenario = { name: string; serverScale: number; build: () => ApiChatMessageData[]; earlier?: () => ApiChatMessageData[] };

const SCENARIOS: Record<string, Scenario> = {
  // (a) one 30k-token tool result arrives at 55% fill
  a_big_tool_result: { build: () => [...run(WINDOW * 0.55), ...step("big", "y".repeat(tokensToChars(30_000)))], name: "a one 30k tool result at 55% fill", serverScale: 1 },
  // (b) one long reasoning step of 15k tokens is kept in history (preserve_thinking) at 60% fill
  b_long_reasoning: { build: () => [...run(WINDOW * 0.6), ...step("think", "ok", "z".repeat(tokensToChars(15_000)))], name: "b one 15k reasoning step at 60% fill", serverScale: 1 },
  // (c) the estimate says 40k, the server counts 58k (scale 1.45). The very first request of a run has no real size to read (nothing can be done for it), so
  // the scenario is the NEXT request: the earlier 40k request was accepted at 58k, then one small step is added
  c_estimate_low: { build: () => [...run(40_000), ...step("next", "x".repeat(tokensToChars(500)))], earlier: () => run(40_000), name: "c estimate 40k (server counts 58k), second request", serverScale: 1.45 },
  // (d) the older part of the run is far bigger than the summary model's window
  d_summary_too_big: { build: () => [...run(WINDOW * 0.62, 3000), ...step("more", "y".repeat(tokensToChars(9_000)))], name: "d summary input bigger than the summary window", serverScale: 1 },
};

/**
 * What fails on main today, `scenario|mode|check` -> the slice that fixes it. Filled from the first real run; a slice that fixes a case deletes its line.
 */
const KNOWN_RED: Record<string, string> = {
  // Off: nothing checks the request before it is sent (fitRequest is a no-op), so the server's refusal is the only guard: B caps the result, G makes the fit Off-safe
  "a_big_tool_result|off|request": "B",
  "b_long_reasoning|off|request": "G",
  // Off: no compaction by design, so the real size cannot help (the history alone is 58k, over 85%); the non-destructive fit of Off is slice G
  "c_estimate_low|off|request": "G",
  // fitForSummary cuts the middle of long messages and stubs old results before the summary call: it fits but is lossy; D summarizes in chunks
  "d_summary_too_big|60|summary_lossless": "D",
  "d_summary_too_big|70|summary_lossless": "D",
  "d_summary_too_big|80|summary_lossless": "D",
};

function caseIt(key: string, title: string, body: () => Promise<void>): void {
  const slice = KNOWN_RED[key];

  if (slice) it.fails(`${title} [red today: slice ${slice}]`, body);
  else it(title, body);
}

beforeEach(() => {
  resetTokenScale();
  resetTrimMemory();
});

for (const [id, scenario] of Object.entries(SCENARIOS)) {
  describe(`one step overflow: ${scenario.name}`, () => {
    for (const mode of MODES) {
      caseIt(`${id}|${mode.label}|request`, `auto-compact ${mode.label}: the first request stays at or under 85% of the window`, async () => {
        const outcome = await sendStep(scenario.build(), mode, scenario.serverScale, scenario.earlier?.());

        expect(outcome.firstTokens).toBeLessThanOrEqual(Math.floor(WINDOW * REQUEST_SHARE));
      });

      caseIt(`${id}|${mode.label}|recovers`, `auto-compact ${mode.label}: the run never ends with "this chat is too long"`, async () => {
        const outcome = await sendStep(scenario.build(), mode, scenario.serverScale, scenario.earlier?.());

        expect(outcome.tooLong).toBe(false);
        expect(outcome.acceptedTokens).toBeGreaterThan(0);
        expect(outcome.acceptedTokens).toBeLessThanOrEqual(WINDOW);
      });
    }
  });
}

describe("one step overflow: (d) the summary call", () => {
  for (const mode of MODES.filter((m) => m.fraction !== null)) {
    caseIt(`d_summary_too_big|${mode.label}|summary_fits`, `auto-compact ${mode.label}: no summary call goes over the summary model's window`, async () => {
      const outcome = await sendStep(SCENARIOS.d_summary_too_big.build(), mode, 1);

      expect(outcome.summaries.length).toBeGreaterThan(0);
      expect(Math.max(...outcome.summaries.map((s) => s.tokens))).toBeLessThanOrEqual(SUMMARY_WINDOW);
    });

    caseIt(`d_summary_too_big|${mode.label}|summary_lossless`, `auto-compact ${mode.label}: everything the compactor asked to summarize reaches the summary model unshortened`, async () => {
      const outcome = await sendStep(SCENARIOS.d_summary_too_big.build(), mode, 1);

      expect(outcome.summaries.length).toBeGreaterThan(0);

      for (const s of outcome.summaries) expect(s.sent).toEqual(s.asked);
    });
  }
});

describe("the harness itself (positive control: the scripted server really refuses and the loop really recovers)", () => {
  it("a request over the window is refused, the real size is learned, and the retry is accepted", async () => {
    const outcome = await sendStep(run(WINDOW * 1.1), MODES[0], 1.45);

    expect(outcome.refusals).toBeGreaterThan(0);
    expect(outcome.firstTokens).toBeGreaterThan(WINDOW);
    expect(tokenScale()).toBeGreaterThan(1.3);
    expect(outcome.tooLong).toBe(false);
  });
});
