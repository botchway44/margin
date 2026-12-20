// The picker's table: widths at 40/60/80/140 columns with CJK and emoji names, cells cut per grapheme, the relative time.
import stringWidth from "string-width";
import { describe, expect, it } from "vitest";
import { CleanRow } from "../../src/chats/clean.js";
import { fit, headerLine, planColumns, relativeTime, rowLine } from "../../src/chats/columns.js";

const NOW = Date.UTC(2026, 11, 20, 12, 0, 0);
const row = (name: string, extra: { workspace?: string; pinned?: boolean; priv?: boolean; lastModified?: number } = {}): CleanRow =>
  CleanRow.of({ id: "x", lastModified: extra.lastModified ?? NOW - 3 * 60_000, name, pinned: extra.pinned ?? false, priv: extra.priv ?? false, workspace: extra.workspace ?? "Project" });

const NAMES = ["plain chat name", "日本語のとても長いチャットの名前日本語のとても長いチャットの名前", "🙂🙂🙂 party planning 🎉🎉🎉 with a very long tail that must be cut", "ééé combining marks everywhere, cut me please, cut me please"];

describe("fit", () => {
  it.each([1, 2, 5, 10, 17])("is exactly %i columns wide for any text, wide characters never split", (width) => {
    for (const text of ["", "abc", "日本語日本語", "🙂🙂🙂🙂", "éééé", "a日b"]) expect(stringWidth(fit(text, width))).toBe(width);
  });

  it("marks a cut with an ellipsis and leaves a short text whole", () => {
    expect(fit("abcdef", 4)).toBe("abc…");
    expect(fit("ab", 4)).toBe("ab  ");
  });
});

describe("relativeTime", () => {
  it("says now, minutes, hours, days, then a date past 30 days", () => {
    expect(relativeTime(NOW - 20_000, NOW)).toBe("now");
    expect(relativeTime(NOW - 3 * 60_000, NOW)).toBe("3 m");
    expect(relativeTime(NOW - 2 * 3_600_000, NOW)).toBe("2 h");
    expect(relativeTime(NOW - 5 * 86_400_000, NOW)).toBe("5 d");
    expect(relativeTime(NOW - 45 * 86_400_000, NOW)).toBe("2026-11-05");
    expect(relativeTime(0, NOW)).toBe("");
  });
});

describe("planColumns", () => {
  it("drops the workspace under 60 columns and the last used under 40", () => {
    expect(planColumns(140).workspace).toBeGreaterThan(0);
    expect(planColumns(60).workspace).toBeGreaterThan(0);
    expect(planColumns(59).workspace).toBe(0);
    expect(planColumns(59).used).toBeGreaterThan(0);
    expect(planColumns(39).used).toBe(0);
    expect(planColumns(40).used).toBeGreaterThan(0);
  });

  it.each([40, 60, 80, 140])("at %i columns every line is exactly as wide as the terminal, with CJK and emoji names", (columns) => {
    const plan = planColumns(columns);

    expect(stringWidth(headerLine(plan))).toBe(columns);
    expect(plan.name).toBeGreaterThanOrEqual(16);

    for (const name of NAMES) {
      for (const selected of [true, false]) {
        const line = rowLine(row(name, { pinned: true, priv: true, workspace: "日本語 workspace 🙂 long name here" }), plan, selected, NOW);

        expect(stringWidth(line)).toBe(columns);
        expect(line).not.toContain("\n");
      }
    }
  });

  it("shows the marks as words", () => {
    const line = rowLine(row("a", { pinned: true, priv: true }), planColumns(80), false, NOW);

    expect(line).toContain("pin");
    expect(line).toContain("priv");
  });
});
