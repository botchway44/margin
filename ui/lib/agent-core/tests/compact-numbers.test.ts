// C-480: the gauge gives real, computed numbers (not a fixed 60% rule) and compact_context refuses while there is room, without a summary call.
import { beforeEach, describe, expect, it } from "vitest";
import { COMPACT_TARGET, compactAnswer, compactFloor, plannedTokensOf, replyReserve } from "../src/compact-tool.js";
import { breakdownRequest, gaugeNote, thousands, withGauge } from "../src/context-gauge.js";
import { MessageRole } from "../src/enums.js";
import { MidRunCompactor } from "../src/midrun-compaction.js";
import { finalizeRequest, toolDefinitionTokens } from "../src/request/normalize.js";
import { recordServerSize, recordSummaryMs, resetServerSize, resetSummaryTimes, sizeNow } from "../src/server-size.js";
import { resetTokenScale } from "../src/token-scale.js";
import type { ApiChatMessageData } from "../src/types.js";

const WINDOW = 100_000;

function toolLoop(steps: number, chars: number): ApiChatMessageData[] {
  const messages: ApiChatMessageData[] = [
    { content: "You are a coding assistant.", role: MessageRole.SYSTEM },
    { content: "Fix the bug.", role: MessageRole.USER },
  ];

  for (let i = 0; i < steps; i += 1) {
    messages.push({ content: "", role: MessageRole.ASSISTANT, tool_calls: [{ function: { arguments: "{}", name: "read_file" }, id: `c${i}`, type: "function" }] });
    messages.push({ content: "x".repeat(chars), role: MessageRole.TOOL, tool_call_id: `c${i}` });
  }

  return messages;
}

/** The value of one field of an event's data, without a cast. */
function field(data: object | undefined, key: string) {
  return data ? Object.entries(data).find(([name]) => name === key)?.[1] : undefined;
}

beforeEach(() => {
  resetTokenScale();
  resetServerSize();
  resetSummaryTimes();
});

describe("the gauge text", () => {
  const big = breakdownRequest(toolLoop(1, 200_000), 0);

  it("gives used, window and the automatic point, and never states a 60% rule", () => {
    const note = gaugeNote(big, WINDOW, { autoFraction: 0.8 }) ?? "";

    expect(note).toMatch(/of 100k tokens; estimated; not checked against the server yet/);
    expect(note).toContain("Margin compacts by itself at 80k, so you do not need to");
    expect(note).toContain("last resort");
    expect(note).toContain("small part");
    expect(note).not.toContain("60%");
  });

  it("says how far the estimate was from the server's count at the last step, computed from that reply", () => {
    recordServerSize(112_000, 100_000, 100_000);
    expect(gaugeNote(big, WINDOW, { autoFraction: 0.8 })).toContain("the estimate ran 12% low at the last step");

    recordServerSize(90_000, 100_000, 100_000);
    expect(gaugeNote(big, WINDOW, { autoFraction: 0.8 })).toContain("the estimate ran 10% high at the last step");

    recordServerSize(100_500, 100_000, 100_000);
    expect(gaugeNote(big, WINDOW, { autoFraction: 0.8 })).toContain("it matched the server's count at the last step");
  });

  it("says it is the server's count when that is known", () => {
    const note = gaugeNote(big, WINDOW, { autoFraction: 0.7, size: { fromServer: true, tokens: 60_000 } }) ?? "";

    expect(note).toContain("60k of 100k tokens; the server's count");
    expect(note).not.toContain("estimated");
    expect(note).toContain("by itself at 70k");
  });

  it("drops 'you do not need to' once the run is past the automatic point", () => {
    const note = gaugeNote(big, WINDOW, { autoFraction: 0.5, size: { fromServer: true, tokens: 60_000 } }) ?? "";

    expect(note).not.toContain("you do not need to");
    expect(note).toContain("Margin compacts at the next step");
  });

  it("says automatic compaction is off, with no point to quote", () => {
    const note = gaugeNote(big, WINDOW, { autoFraction: null }) ?? "";

    expect(note).toContain("Automatic compaction is off");
    expect(note).not.toContain("by itself at");
  });

  it("says what a compaction cost lately (median of the measured ones), or that it is not measured yet", () => {
    expect(gaugeNote(big, WINDOW, { autoFraction: 0.8 })).toContain("its time is not measured yet");

    for (const ms of [20_000, 90_000, 40_000]) recordSummaryMs(ms);
    expect(gaugeNote(big, WINDOW, { autoFraction: 0.8 })).toContain("lately about 40 s");
  });

  it("says the window is unknown instead of inventing one", () => {
    const note = gaugeNote(big, null) ?? "";

    expect(note).toContain("the window size is not known");
    expect(note).toContain("Do not assume a window");
    expect(note).not.toMatch(/context \d+%/);
    expect(gaugeNote(breakdownRequest(toolLoop(1, 2_000), 0), null)).toBeNull();
  });

  it("uses the caller's automatic point over the saved settings (the CLI's --threshold)", () => {
    const messages = toolLoop(1, 200_000);
    const body = finalizeRequest({ autoFraction: 0.9, messages, options: {}, settings: { compactionAuto: false }, windowTokens: WINDOW });
    const last = String(body.messages[body.messages.length - 1].content);

    expect(last).toContain("by itself at 90k");
  });
});

describe("server size", () => {
  it("is used while it fits the request and refused when the request is smaller than what was counted (another chat)", () => {
    recordServerSize(60_000, 50_000);

    expect(sizeNow(52_000)).toEqual({ fromServer: true, tokens: 62_000 });
    expect(sizeNow(49_999).fromServer).toBe(false);
    expect(sizeNow(49_999).tokens).toBe(49_999);
    expect(sizeNow(200_000).fromServer).toBe(false);
  });
});

describe("server size per chat", () => {
  it("one chat's count never reaches another chat's gauge, and a new run in one does not wipe the other's", () => {
    recordServerSize(12_000, 10_000, 10_000, "A");

    expect(sizeNow(12_000, "B")).toEqual({ fromServer: false, tokens: 12_000 });
    expect(sizeNow(12_000, "A").fromServer).toBe(true);
    expect(gaugeNote(breakdownRequest(toolLoop(1, 200_000), 0), WINDOW, { convId: "B" })).toContain("not checked against the server yet");
    expect(gaugeNote(breakdownRequest(toolLoop(1, 200_000), 0), WINDOW, { convId: "A" })).toContain("the estimate ran 20% low");

    resetServerSize("B");
    expect(sizeNow(12_000, "A").fromServer).toBe(true);
    resetServerSize();
    expect(sizeNow(12_000, "A").fromServer).toBe(false);
  });

  it("keeps a bounded number of chats, the oldest going first", () => {
    for (let i = 0; i < 25; i += 1) recordServerSize(2_000, 1_000, 1_000, `chat-${i}`);

    expect(sizeNow(1_000, "chat-0").fromServer).toBe(false);
    expect(sizeNow(1_000, "chat-24").fromServer).toBe(true);
  });
});

describe("compactFloor and compactAnswer", () => {
  it("is half the automatic point, never under the target the compaction shrinks to, and half the window when Off", () => {
    expect(COMPACT_TARGET).toBe(0.35);
    expect(compactFloor(WINDOW, 0.8)).toBe(40_000);
    expect(compactFloor(WINDOW, 0.7)).toBe(35_000);
    expect(compactFloor(WINDOW, 0.6)).toBe(35_000);
    expect(compactFloor(WINDOW, null)).toBe(50_000);
  });

  it("refuses under the floor with the numbers and a way forward", () => {
    const answer = compactAnswer({ fromServer: false, tokens: 20_000 }, WINDOW, 0.8);

    expect(answer.compact).toBe(false);
    expect(answer.reply).toContain("No need yet: about 20k tokens used of 100k");
    expect(answer.reply).toContain("automatic compaction at 80k");
    expect(answer.reply).toContain("about 80k left");
    expect(answer.reply).toContain("Read big things in parts (a line range or a search)");
    expect(answer.reply).toContain("planned_tokens");
  });

  it("subtracts the room kept for the reply from what is left", () => {
    const answer = compactAnswer({ fromServer: false, tokens: 20_000 }, WINDOW, 0.8, { reserve: 8_000 });

    expect(answer.reply).toContain("about 72k left after the room kept for your reply");
    expect(replyReserve({ max_tokens: 8000 })).toBe(8_000);
    expect(replyReserve({ max_tokens: -1 })).toBe(0);
    expect(replyReserve({})).toBe(0);
  });

  it("compacts at or above the floor, and when the size was not measured yet", () => {
    expect(compactAnswer({ fromServer: false, tokens: 40_000 }, WINDOW, 0.8).compact).toBe(true);
    expect(compactAnswer(null, WINDOW, 0.8).compact).toBe(true);
  });

  it("adds what the model says its next step needs (planned_tokens) to the size", () => {
    expect(compactAnswer({ fromServer: false, tokens: 20_000 }, WINDOW, 0.8, { planned: 19_999 }).compact).toBe(false);
    expect(compactAnswer({ fromServer: false, tokens: 20_000 }, WINDOW, 0.8, { planned: 20_000 }).compact).toBe(true);
    expect(plannedTokensOf({ planned_tokens: 25_000.9 })).toBe(25_000);
    expect(plannedTokensOf({ planned_tokens: "lots" })).toBe(0);
    expect(plannedTokensOf({ planned_tokens: -5 })).toBe(0);
    expect(plannedTokensOf({})).toBe(0);
  });

  it("Off: refuses under half the window, compacts from half", () => {
    const low = compactAnswer({ fromServer: true, tokens: 49_000 }, WINDOW, null);

    expect(low.compact).toBe(false);
    expect(low.reply).toContain("automatic compaction is off");
    expect(low.reply).toContain("the server's count");
    expect(compactAnswer({ fromServer: true, tokens: 50_000 }, WINDOW, null).compact).toBe(true);
  });

  it("says the reply reserve is bigger than the room left instead of 'No need yet'", () => {
    const answer = compactAnswer({ fromServer: false, tokens: 30_000 }, WINDOW, 0.8, { reserve: 80_000 });

    expect(answer.compact).toBe(false);
    expect(answer.reply).toContain("reply reserve (80k tokens) is larger than the room left (70k of 100k");
    expect(answer.reply).not.toContain("No need yet");
  });

  it("says there is nothing older to summarize when the floor passes but nothing can be cut", () => {
    const answer = compactAnswer({ fromServer: false, tokens: 60_000 }, WINDOW, 0.8, { cuttable: false });

    expect(answer.compact).toBe(false);
    expect(answer.reply).toContain("nothing older to summarize");
  });

  it("unknown window: says so, compacts nothing", () => {
    const answer = compactAnswer({ fromServer: false, tokens: 90_000 }, null, 0.8);

    expect(answer.compact).toBe(false);
    expect(answer.reply).toContain("not known");
  });
});

describe("compact_context through the compactor", () => {
  function make(options: { delayMs?: number; enabled?: boolean; threshold?: number; window?: number | null } = {}) {
    let summaries = 0;
    const events: Array<{ kind: string; data: object }> = [];
    const compactor = new MidRunCompactor({
      enabled: () => options.enabled ?? true,
      extraTokens: () => 0,
      onEvent: (kind, data) => events.push({ data, kind }),
      replyTokens: () => 0,
      summarize: async () => {
        summaries += 1;

        if (options.delayMs) await new Promise((resolve) => setTimeout(resolve, options.delayMs));

        return "Earlier: read files.";
      },
      threshold: () => options.threshold ?? 0.8,
      windowTokens: () => (options.window === undefined ? 65_536 : options.window),
    });

    return { compactor, events, summaries: () => summaries };
  }

  it("refuses with the numbers while there is room, and a later prepare makes no summary call", async () => {
    const { compactor, summaries } = make();
    const sent = toolLoop(4, 12_000);

    await compactor.prepare("c", sent, undefined, 0);

    const answer = compactor.requestCompaction("c");

    expect(answer.compact).toBe(false);
    expect(answer.reply).toContain("No need yet");
    await compactor.prepare("c", sent, undefined, 0);
    expect(summaries()).toBe(0);
  });

  it("the number the gauge shows is the number the refusal quotes (the tool definitions are measured, not a constant)", async () => {
    const { compactor } = make({ window: WINDOW });
    const messages = toolLoop(5, 20_000);
    const tools = Array.from({ length: 40 }, (_, i) => ({
      function: { description: `Tool number ${i}. ${"It does something useful. ".repeat(20)}`, name: `tool_${i}`, parameters: { properties: {}, type: "object" } },
      type: "function" as const,
    }));
    const toolTokens = toolDefinitionTokens(tools);

    expect(toolTokens).toBeGreaterThan(2_500);
    await compactor.prepare("c", messages, undefined, toolTokens);

    const used = /about ([\d.]+k?) tokens used/.exec(compactor.requestCompaction("c").reply)?.[1];
    // the gauge only speaks from half a window, so it is asked with a window this run fills past half; the used number is the same
    const gauge = withGauge(messages, 60_000, toolTokens, 0.8)[messages.length - 1].content;

    expect(used).toBeDefined();
    expect(String(gauge)).toContain(`(${used} of ${thousands(60_000)} tokens`);
  });

  it("compacts once above the floor, and logs that the model asked", async () => {
    const { compactor, events, summaries } = make();
    const sent = toolLoop(8, 12_000);

    await compactor.prepare("c", sent, undefined, 0);
    expect(compactor.requestCompaction("c").compact).toBe(true);
    await compactor.prepare("c", sent, undefined, 0);
    expect(summaries()).toBe(1);

    const start = events.find((e) => e.kind === "compaction.midrun_start");

    expect(start?.data).toMatchObject({ forced: true, reason: "asked", thresholdPct: 80, window: 65_536 });
    expect(field(start?.data, "limit")).toBe(Math.floor(65_536 * COMPACT_TARGET));
  });

  it("a planned step the room cannot take makes it compact even from a small size", async () => {
    const { compactor } = make();

    await compactor.prepare("c", toolLoop(4, 12_000), undefined, 0);
    expect(compactor.requestCompaction("c").compact).toBe(false);
    expect(compactor.requestCompaction("c", 30_000).compact).toBe(true);
  });

  it("uses the server's count when it is known", async () => {
    const { compactor } = make();
    const sent = toolLoop(4, 12_000);

    await compactor.prepare("c", sent, undefined, 0);
    // the server says the request was really 60k tokens, though the estimate is about 14k
    recordServerSize(60_000, 13_000, 13_000, "c");
    await compactor.prepare("c", sent, undefined, 0);
    expect(compactor.requestCompaction("c").compact).toBe(true);
  });

  it("after an automatic compaction the tool judges by the new, small size", async () => {
    const { compactor, events } = make({ threshold: 0.8, window: 128_000 });
    const sent = toolLoop(8, 45_000);

    await compactor.prepare("c", sent, undefined, 0);

    const start = events.find((e) => e.kind === "compaction.midrun_start");

    expect(field(start?.data, "reason")).toBe("auto");
    expect(Number(field(start?.data, "before"))).toBeGreaterThan(102_400);

    const ok = events.find((e) => e.kind === "compaction.midrun_ok");
    const after = Number(field(ok?.data, "after"));
    const answer = compactor.requestCompaction("c");

    expect(answer.compact).toBe(false);
    expect(answer.reply).toContain(`about ${thousands(after)} tokens used`);
  });

  it("Off: a request under half the window is refused, and nothing is logged", async () => {
    const { compactor, events } = make({ enabled: false });

    await compactor.prepare("c", toolLoop(8, 12_000), undefined, 0);
    expect(compactor.requestCompaction("c").compact).toBe(false);
    expect(events.length).toBe(0);
  });

  it("unknown window: answers in words, nothing is requested", async () => {
    const { compactor, summaries } = make({ window: null });

    await compactor.prepare("c", toolLoop(8, 12_000), undefined, 0);

    const answer = compactor.requestCompaction("c");

    expect(answer.compact).toBe(false);
    expect(answer.reply).toContain("not known");
    await compactor.prepare("c", toolLoop(8, 12_000), undefined, 0);
    expect(summaries()).toBe(0);
  });

  it("after an overflow retry the tool judges by the measured tool weight, not a constant", async () => {
    const light = make();
    const heavy = make();

    await light.compactor.prepare("c", toolLoop(4, 12_000), 9_000, 0);
    await heavy.compactor.prepare("c", toolLoop(4, 12_000), 9_000, 10_000);

    const used = (r: string) => Number(/about ([\d.]+)k tokens used/.exec(r)?.[1]) * 1000;

    expect(used(heavy.compactor.requestCompaction("c").reply)).toBeGreaterThan(used(light.compactor.requestCompaction("c").reply) + 9_000);
  });

  it("with nothing older than the kept steps, compact_context says so and sets nothing", async () => {
    const { compactor, summaries } = make({ window: 20_000 });
    const sent = toolLoop(1, 40_000);

    await compactor.prepare("c", sent, undefined, 0);

    const answer = compactor.requestCompaction("c", 20_000);

    expect(answer.compact).toBe(false);
    expect(answer.reply).toContain("nothing older to summarize");
    await compactor.prepare("c", sent, undefined, 0);
    expect(summaries()).toBe(0);
  });

  it("an automatic compaction logs why: window, forced false, reason auto, limit and thresholdPct", async () => {
    const { compactor, events } = make({ threshold: 0.6 });

    await compactor.prepare("c", toolLoop(8, 20_000), undefined, 0);

    const start = events.find((e) => e.kind === "compaction.midrun_start");

    expect(start?.data).toMatchObject({ forced: false, limit: Math.floor(65_536 * 0.6), reason: "auto", thresholdPct: 60, window: 65_536 });
  });

  it("a server-forced compaction (overflow retry) is logged as overflow", async () => {
    const { compactor, events } = make({ enabled: false });

    await compactor.prepare("c", toolLoop(8, 12_000), 5_000);

    const start = events.find((e) => e.kind === "compaction.midrun_start");

    expect(start?.data).toMatchObject({ forced: true, limit: 5_000, reason: "overflow", thresholdPct: null });
  });

  it("measures how long the summaries take, for the gauge", async () => {
    const { compactor } = make({ delayMs: 5 });

    await compactor.prepare("c", toolLoop(12, 20_000), undefined, 0);
    expect(gaugeNote(breakdownRequest(toolLoop(1, 200_000), 0), WINDOW, { autoFraction: 0.8 })).toContain("lately about 1 s");
  });

  it("a new run does not borrow the last run's server count (another chat, another model)", async () => {
    const { compactor } = make();
    const sent = toolLoop(4, 12_000);

    recordServerSize(60_000, 13_000, 13_000, "other");
    compactor.reset("other");
    await compactor.prepare("other", sent, undefined, 0);

    const answer = compactor.requestCompaction("other");

    expect(answer.compact).toBe(false);
    expect(answer.reply).toContain("estimated");
  });

  it("the compactor's automatic point is the one value for the gauge and the tool", () => {
    expect(make({ threshold: 0.55 }).compactor.autoFraction()).toBe(0.55);
    expect(make({ enabled: false }).compactor.autoFraction()).toBeNull();
  });
});
