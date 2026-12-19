// C-468 slice B: one tool result is cut at the source to a share of the window that is LEFT, so one step can never push the next request past the window.
import { beforeEach, describe, expect, it } from "vitest";
import { estimateRequestTokens } from "../src/context-fit.js";
import { MessageRole } from "../src/enums.js";
import { finalizeRequest } from "../src/request/normalize.js";
import { resetTokenScale } from "../src/token-scale.js";
import { ContextFill, capToolResult, RESULT_FLOOR_TOKENS, RESULT_SHARE } from "../src/tool-result-cap.js";
import type { ApiChatMessageData } from "../src/types.js";

const WINDOW = 65_536;
const CHARS = 3.5; // COMPACTION.CHARS_PER_TOKEN
const ID = "A1b2C3d4E5f6G7h8I9j0K1l2";

beforeEach(() => resetTokenScale());

/** A store that keeps what it is given, as POST /api/outputs/save does. */
function store() {
  const saved: { text: string; tool: string }[] = [];

  return { saved, save: async (text: string, tool: string) => (saved.push({ text, tool }), ID) };
}

const big = (tokens: number) => Array.from({ length: Math.ceil((tokens * CHARS) / 10) }, (_, i) => `line ${String(i).padStart(4, "0")}`.padEnd(9) + "\n").join("");

describe("capToolResult", () => {
  it("a 30k-token result at 55% fill leaves the next request at or under 85% of the window, with auto-compact Off too, and the rest is saved", async () => {
    const filled = Math.floor(WINDOW * 0.55);
    const history: ApiChatMessageData[] = [
      { content: "s".repeat(Math.floor((filled - 100) * CHARS)), role: MessageRole.SYSTEM },
      { content: "read it", role: MessageRole.USER },
    ];
    const kept = store();
    const whole = big(30_000);
    const capped = await capToolResult(whole, { fill: filled, save: kept.save, tool: "read_file", windowTokens: WINDOW });

    expect(capped.cut).toBe(true);
    expect(kept.saved).toEqual([{ text: whole, tool: "read_file" }]);
    expect(capped.content).toContain(`[full text: output_read id=${ID}]`);

    const next = finalizeRequest({
      messages: [...history, { content: capped.content, role: MessageRole.TOOL, tool_call_id: "1" }],
      options: {},
      settings: { compactionAuto: false },
      windowTokens: WINDOW,
    });

    expect(estimateRequestTokens(next.messages as ApiChatMessageData[])).toBeLessThanOrEqual(Math.floor(WINDOW * 0.85));
    // it is the SAME bound the share promises: what was added is at most 25% of what was left
    expect(capped.content.length / CHARS).toBeLessThanOrEqual((WINDOW - filled) * RESULT_SHARE + 300);
  });

  it("says in plain words how much was cut and how to read it: the tool, the id and the offset", async () => {
    const { content } = await capToolResult(big(30_000), { fill: 36_000, save: store().save, tool: "read_file", windowTokens: WINDOW });

    expect(content).toMatch(/\d+ characters not shown/);
    expect(content).toContain("output_read");
    expect(content).toContain(`id=${ID}`);
    expect(content).toMatch(/offset=\d+/);
    expect(content).toContain("read_file");
  });

  it("the same input and fill give byte-identical output (a retry or a resend changes nothing)", async () => {
    const options = { fill: 36_000, save: store().save, tool: "read_file", windowTokens: WINDOW };
    const first = await capToolResult(big(30_000), options);
    const second = await capToolResult(big(30_000), options);

    expect(second.content).toBe(first.content);
  });

  it("a small result is untouched and nothing is saved", async () => {
    const kept = store();
    const small = "x".repeat(Math.floor(RESULT_FLOOR_TOKENS * CHARS) - 10);
    const result = await capToolResult(small, { fill: WINDOW - 100, save: kept.save, tool: "shell", windowTokens: WINDOW });

    expect(result).toEqual({ content: small, cut: false });
    expect(kept.saved).toEqual([]);
  });

  it("an unknown window leaves the result as it is", async () => {
    const kept = store();
    const whole = big(30_000);

    for (const windowTokens of [null, 0]) {
      expect(await capToolResult(whole, { fill: 36_000, save: kept.save, tool: "read_file", windowTokens })).toEqual({ content: whole, cut: false });
    }

    expect(kept.saved).toEqual([]);
  });

  it("output_read's own answer is never cut (it is already bounded, and cutting it would loop)", async () => {
    const page = "p".repeat(8_000);

    expect(await capToolResult(page, { fill: WINDOW - 500, save: store().save, tool: "output_read", windowTokens: WINDOW })).toEqual({ content: page, cut: false });
  });

  it("when the rest cannot be saved the result is still cut, and says so", async () => {
    const { content, cut } = await capToolResult(big(30_000), { fill: 36_000, save: async () => null, tool: "shell", windowTokens: WINDOW });

    expect(cut).toBe(true);
    expect(content).toContain("could not be saved");
    expect(content).not.toContain("[full text:");
    expect(content.length).toBeLessThan(30_000 * CHARS * 0.5);
  });

  it("an empty window left still lets the floor through, not a zero-length result", async () => {
    const { content } = await capToolResult(big(30_000), { fill: WINDOW + 1_000, save: store().save, tool: "read_file", windowTokens: WINDOW });

    expect(content.length).toBeGreaterThan(RESULT_FLOOR_TOKENS * CHARS * 0.5);
  });
});

describe("ContextFill", () => {
  it("is what the last request carried, plus each result added since (parallel calls in one step see each other)", () => {
    const fill = new ContextFill();

    expect(fill.get()).toBe(0);
    fill.set(40_000);
    fill.add(5_000);
    expect(fill.get()).toBe(45_000);
    fill.set(30_000);
    expect(fill.get()).toBe(30_000);
  });
});
