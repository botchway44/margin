// C-508: the second guard. It counts tool results this run has already seen, in a row; it never looks at the arguments.
import { describe, expect, it } from "vitest";
import { STALL_LIMIT, StallGuard } from "../../src/stall-guard.js";

describe("StallGuard", () => {
  it("a run whose results keep changing never trips, however long", () => {
    const guard = new StallGuard();

    for (let i = 0; i < 500; i++) expect(guard.record(`result ${i}`)).toBe(false);
  });

  it("trivially different calls (paris, 'paris ', Paris) that give the same result trip it after STALL_LIMIT repeats", () => {
    const guard = new StallGuard();
    const results = ["paris", "paris ", "Paris"].map(() => "No notes found.");

    expect(STALL_LIMIT).toBe(25);
    expect(guard.record(results[0])).toBe(false);

    for (let i = 1; i < STALL_LIMIT; i++) expect(guard.record(results[i % 3])).toBe(false);

    expect(guard.record(results[0])).toBe(true);
  });

  it("a new result in between starts the count again", () => {
    const guard = new StallGuard();

    guard.record("a");

    for (let i = 0; i < STALL_LIMIT - 1; i++) guard.record("a");

    expect(guard.record("b")).toBe(false);

    for (let i = 0; i < STALL_LIMIT - 1; i++) expect(guard.record("a")).toBe(false);
  });

  it("a cycle longer than the repeat guard's 12-call window is caught", () => {
    const guard = new StallGuard();
    const cycle = Array.from({ length: 15 }, (_, i) => `page ${i}`);
    let stopped = false;

    for (let round = 0; round < 4 && !stopped; round++) for (const r of cycle) stopped = guard.record(r) || stopped;

    expect(stopped).toBe(true);
  });
});
