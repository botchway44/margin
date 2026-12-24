// C-508: the second guard. It counts tool results this run has already seen, in a row; it never looks at the arguments.
import { describe, expect, it } from "vitest";
import { STALL_LIMIT, StallGuard } from "../../src/stall-guard.js";

describe("StallGuard", () => {
  it("a run whose results keep changing never trips, however long", () => {
    const guard = new StallGuard();

    for (let i = 0; i < 500; i++) expect(guard.record("read_file", `result ${i}`)).toBe(false);
  });

  it("the same result again and again trips after STALL_LIMIT repeats, whatever the arguments were", () => {
    const guard = new StallGuard();

    expect(STALL_LIMIT).toBe(25);
    expect(guard.record("notebook_search", "No notes found.")).toBe(false);

    for (let i = 1; i < STALL_LIMIT; i++) expect(guard.record("notebook_search", "No notes found.")).toBe(false);

    expect(guard.record("notebook_search", "No notes found.")).toBe(true);
  });

  it("a new result in between starts the count again", () => {
    const guard = new StallGuard();

    for (let i = 0; i < STALL_LIMIT; i++) guard.record("read_file", "a");

    expect(guard.record("read_file", "b")).toBe(false);

    for (let i = 0; i < STALL_LIMIT - 1; i++) expect(guard.record("read_file", "a")).toBe(false);
  });

  it("a cycle longer than the repeat guard's 12-call window is caught", () => {
    const guard = new StallGuard();
    let stopped = false;

    for (let round = 0; round < 4 && !stopped; round++) for (let i = 0; i < 15; i++) stopped = guard.record("read_file", `page ${i}`) || stopped;

    expect(stopped).toBe(true);
  });

  it("30 edit_file results on one file never stall: a write or edit repeats its result legitimately", () => {
    const guard = new StallGuard();

    for (let i = 0; i < 30; i++) expect(guard.record("edit_file", "file edited: src/a.ts (1 edits)")).toBe(false);
    for (let i = 0; i < 30; i++) expect(guard.record("write_file", "file written: src/b.ts")).toBe(false);
  });

  it("30 silent exit-0 shell commands never stall, but a repeated command that printed something does", () => {
    const guard = new StallGuard();

    for (let i = 0; i < 30; i++) expect(guard.record("exec_shell_command", "[exit code 0]")).toBe(false);

    let stopped = false;

    for (let i = 0; i < 30; i++) stopped = guard.record("exec_shell_command", "ok\n[exit code 0]") || stopped;

    expect(stopped).toBe(true);
  });

  it("neutral results neither count nor reset: edits in the middle of a stall do not hide it", () => {
    const guard = new StallGuard();
    let stopped = false;

    for (let i = 0; i < 40; i++) {
      stopped = guard.record("read_file", "same") || stopped;
      guard.record("edit_file", "file edited: x (1 edits)");
    }

    expect(stopped).toBe(true);
  });

  it("reset (a compaction: the model lost its old results) forgets what was seen", () => {
    const guard = new StallGuard();

    for (let i = 0; i < STALL_LIMIT; i++) guard.record("read_file", "a");

    guard.reset();

    expect(guard.record("read_file", "a")).toBe(false);

    for (let i = 0; i < STALL_LIMIT - 1; i++) expect(guard.record("read_file", "a")).toBe(false);
  });
});
