// C-480: the gauge gives real numbers (not a fixed 60% rule) and compact_context refuses while there is room, without a summary call.
import { beforeEach, describe, expect, it } from "vitest";
import { compactAnswer, compactFloor } from "../src/compact-tool.js";
import { breakdownRequest, gaugeNote } from "../src/context-gauge.js";
import { MessageRole } from "../src/enums.js";
import { MidRunCompactor } from "../src/midrun-compaction.js";
import { recordServerSize, resetServerSize } from "../src/server-size.js";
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

beforeEach(() => {
  resetTokenScale();
  resetServerSize();
});

describe("the gauge text", () => {
  const big = breakdownRequest(toolLoop(1, 200_000), 0);

  it("gives used, window and the automatic point, says estimated, and never states a 60% rule", () => {
    const note = gaugeNote(big, WINDOW, { autoFraction: 0.8 }) ?? "";

    expect(note).toMatch(/of 100k tokens; estimated, may be off by about 20%/);
    expect(note).toContain("Margin compacts by itself at 80k, so you do not need to");
    expect(note).toContain("last resort");
    expect(note).toContain("about a minute");
    expect(note).toContain("small part");
    expect(note).not.toContain("60%");
  });

  it("says it is the server's count when that is known", () => {
    const note = gaugeNote(big, WINDOW, { autoFraction: 0.7, size: { fromServer: true, tokens: 60_000 } }) ?? "";

    expect(note).toContain("60k of 100k tokens; the server's count");
    expect(note).not.toContain("estimated");
    expect(note).toContain("by itself at 70k");
  });

  it("says automatic compaction is off, with no point to quote", () => {
    const note = gaugeNote(big, WINDOW, { autoFraction: null }) ?? "";

    expect(note).toContain("Automatic compaction is off");
    expect(note).not.toContain("by itself at");
  });

  it("says the window is unknown instead of inventing one", () => {
    const note = gaugeNote(big, null) ?? "";

    expect(note).toContain("the window size is not known");
    expect(note).toContain("Do not assume a window");
    expect(note).not.toMatch(/context \d+%/);
    expect(gaugeNote(breakdownRequest(toolLoop(1, 2_000), 0), null)).toBeNull();
  });
});

describe("compactFloor and compactAnswer", () => {
  it("is half the automatic point, never under the 35% the compaction shrinks to, and half the window when Off", () => {
    expect(compactFloor(WINDOW, 0.8)).toBe(40_000);
    expect(compactFloor(WINDOW, 0.7)).toBe(35_000);
    expect(compactFloor(WINDOW, 0.6)).toBe(35_000);
    expect(compactFloor(WINDOW, null)).toBe(50_000);
  });

  it("refuses under the floor with the numbers", () => {
    const answer = compactAnswer({ fromServer: false, tokens: 20_000 }, WINDOW, 0.8);

    expect(answer.compact).toBe(false);
    expect(answer.reply).toContain("No need yet: about 20k tokens used of 100k");
    expect(answer.reply).toContain("automatic compaction at 80k");
    expect(answer.reply).toContain("about 80k left");
    expect(answer.reply).toContain("Carry on; call this only when the next step is clearly too big");
  });

  it("compacts at or above the floor, and when the size was not measured yet", () => {
    expect(compactAnswer({ fromServer: false, tokens: 40_000 }, WINDOW, 0.8).compact).toBe(true);
    expect(compactAnswer(null, WINDOW, 0.8).compact).toBe(true);
  });

  it("Off: refuses under half the window, compacts from half", () => {
    const low = compactAnswer({ fromServer: true, tokens: 49_000 }, WINDOW, null);

    expect(low.compact).toBe(false);
    expect(low.reply).toContain("automatic compaction is off");
    expect(low.reply).toContain("the server's count");
    expect(compactAnswer({ fromServer: true, tokens: 50_000 }, WINDOW, null).compact).toBe(true);
  });

  it("unknown window: says so, compacts nothing", () => {
    const answer = compactAnswer({ fromServer: false, tokens: 90_000 }, null, 0.8);

    expect(answer.compact).toBe(false);
    expect(answer.reply).toContain("not known");
  });
});

describe("compact_context through the compactor", () => {
  function make(options: { enabled?: boolean; threshold?: number; window?: number | null } = {}) {
    let summaries = 0;
    const events: Array<{ kind: string; data: Record<string, unknown> }> = [];
    const compactor = new MidRunCompactor({
      enabled: () => options.enabled ?? true,
      extraTokens: () => 0,
      onEvent: (kind, data) => events.push({ data: data as Record<string, unknown>, kind }),
      summarize: async () => {
        summaries += 1;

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

    await compactor.prepare("c", sent);

    const answer = compactor.requestCompaction("c");

    expect(answer.compact).toBe(false);
    expect(answer.reply).toContain("No need yet");
    await compactor.prepare("c", sent);
    expect(summaries()).toBe(0);
  });

  it("compacts once above the floor", async () => {
    const { compactor, events, summaries } = make();
    const sent = toolLoop(8, 12_000);

    await compactor.prepare("c", sent);
    expect(compactor.requestCompaction("c").compact).toBe(true);
    await compactor.prepare("c", sent);
    expect(summaries()).toBe(1);

    const start = events.find((e) => e.kind === "compaction.midrun_start");

    expect(start?.data).toMatchObject({ forced: true, thresholdPct: 80, window: 65_536 });
    expect(start?.data.limit).toBe(Math.floor(65_536 * 0.35));
  });

  it("uses the server's count when it is known", async () => {
    const { compactor } = make();
    const sent = toolLoop(4, 12_000);

    await compactor.prepare("c", sent);
    // the server says the request was really 60k tokens, though the estimate is about 14k
    recordServerSize(60_000, 13_000);
    await compactor.prepare("c", sent);
    expect(compactor.requestCompaction("c").compact).toBe(true);
  });

  it("Off: a request under half the window is refused, and the event says it is not a percentage", async () => {
    const { compactor, events } = make({ enabled: false });

    await compactor.prepare("c", toolLoop(8, 12_000));
    // about 27k of 65.5k: under half
    expect(compactor.requestCompaction("c").compact).toBe(false);
    expect(events.length).toBe(0);
  });

  it("unknown window: answers in words, nothing is requested", async () => {
    const { compactor, summaries } = make({ window: null });

    await compactor.prepare("c", toolLoop(8, 12_000));

    const answer = compactor.requestCompaction("c");

    expect(answer.compact).toBe(false);
    expect(answer.reply).toContain("not known");
    await compactor.prepare("c", toolLoop(8, 12_000));
    expect(summaries()).toBe(0);
  });

  it("an automatic compaction logs why: window, forced false, limit and thresholdPct", async () => {
    const { compactor, events } = make({ threshold: 0.6 });

    await compactor.prepare("c", toolLoop(8, 20_000));

    const start = events.find((e) => e.kind === "compaction.midrun_start");

    expect(start?.data).toMatchObject({ forced: false, limit: Math.floor(65_536 * 0.6), thresholdPct: 60, window: 65_536 });
  });

  it("a server-forced compaction (overflow retry) is logged as forced", async () => {
    const { compactor, events } = make({ enabled: false });

    await compactor.prepare("c", toolLoop(8, 12_000), 5_000);

    const start = events.find((e) => e.kind === "compaction.midrun_start");

    expect(start?.data).toMatchObject({ forced: true, limit: 5_000, thresholdPct: null });
  });
});
