import { describe, expect, it } from "vitest";
import { applyKey, emptyEdit, type LineEdit } from "../../src/tui/edit.js";
import { cardDuration, cardLabel, statusFields, tokenCount } from "../../src/tui/layout.js";
import { parseMarkdown } from "../../src/tui/markdown-lite.js";
import type { ToolCard } from "../../src/tui/state.js";

function typeLine(edit: LineEdit, text: string): LineEdit {
  let state = edit;

  for (const ch of text) state = applyKey(state, ch, {}).edit;

  return state;
}

describe("input line", () => {
  it("types, edits, and sends on Enter; history comes back with the up arrow", () => {
    let edit = typeLine(emptyEdit(), "helo");

    edit = applyKey(edit, "", { leftArrow: true }).edit;
    edit = applyKey(edit, "l", {}).edit;
    expect(edit.text).toBe("hello");
    expect(applyKey(edit, "", { backspace: true }).edit.text).toBe("helo");

    const sent = applyKey(edit, "", { return: true });

    expect(sent.submit).toBe("hello");
    expect(sent.edit.text).toBe("");

    const up = applyKey(typeLine(sent.edit, "draft"), "", { upArrow: true }).edit;

    expect(up.text).toBe("hello");
    expect(applyKey(up, "", { downArrow: true }).edit.text).toBe("draft");
  });

  it("an empty line is not sent; pasted newlines and escapes become one inert line", () => {
    expect(applyKey(emptyEdit(), "", { return: true }).submit).toBeNull();
    expect(applyKey(emptyEdit(), "x\ny\x1b]0;t\x07z", {}).edit.text).toBe("x yz");
    expect(applyKey(emptyEdit(), "c", { ctrl: true }).edit.text).toBe("");
  });
});

describe("markdown-lite", () => {
  it("reads fenced code, code spans and bold, and nothing else", () => {
    const blocks = parseMarkdown("a **b** `c` <b>d</b>\n\n```ts\nlet x = 1;\n```\nend");

    expect(blocks[0]).toEqual({ kind: "paragraph", spans: [{ kind: "text", text: "a " }, { kind: "bold", text: "b" }, { kind: "text", text: " " }, { kind: "code", text: "c" }, { kind: "text", text: " <b>d</b>" }] });
    expect(blocks[1]).toEqual({ kind: "blank" });
    expect(blocks[2]).toEqual({ kind: "code", lines: ["let x = 1;"] });
    expect(blocks[3]).toEqual({ kind: "paragraph", spans: [{ kind: "text", text: "end" }] });
  });

  it("an unclosed fence still shows its lines", () => {
    expect(parseMarkdown("```\nx")).toEqual([{ kind: "code", lines: ["x"] }]);
  });
});

describe("status line and tool cards", () => {
  const facts = { lastStepTokens: 4200, lastTurnMs: 8000, windowTokens: 128000 };
  const input = { facts, folder: "~/project", modelName: "Muse 30B", modelUrl: "http://127.0.0.1:8123", tools: "shell" };

  it("shows only what exists, and drops folder, tools and timing when narrow", () => {
    expect(statusFields(input, 100)).toEqual(["Muse 30B", "ctx 4.2K / 128K", "last turn 8.0 s", "~/project", "tools: shell"]);
    expect(statusFields(input, 40)).toEqual(["Muse 30B", "ctx 4.2K / 128K"]);
    expect(statusFields({ ...input, facts: { lastStepTokens: null, lastTurnMs: null, windowTokens: null }, modelName: null }, 100)).toEqual(["http://127.0.0.1:8123", "~/project", "tools: shell"]);
    expect(statusFields(input, 100).join(" ")).not.toMatch(/tok\/s/);
  });

  it("formats token counts", () => {
    expect([900, 4200, 128000, 131072].map(tokenCount)).toEqual(["900", "4.2K", "128K", "131K"]);
  });

  const card: ToolCard = { detail: "src/foo.ts", durationMs: 100, exit: null, id: "1", kind: "tool", name: "read_file", refusal: null, shell: false, startedAt: 0, status: "ok" };

  it("a card is its icon, name and argument, with a duration only when wide", () => {
    expect(cardLabel(card)).toBe("✓ read_file src/foo.ts");
    expect(cardLabel({ ...card, detail: "npm test", shell: true, status: "failed" })).toBe("✗ $ npm test");
    expect(cardDuration(card, 0, 100)).toBe("0.1 s");
    expect(cardDuration(card, 0, 40)).toBe("");
    expect(cardDuration({ ...card, durationMs: null, status: "running" }, 3000, 100)).toBe("3.0 s");
  });
});
