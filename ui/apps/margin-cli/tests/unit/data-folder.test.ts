// The folder rules of `stack --data-dir` and `snapshot`: no store is started here, so these run in milliseconds.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { claimDataFolder, heldByStore, isMarginCliFolder, MARKER } from "../../src/data-folder.js";
import { LiveRefusal } from "../../src/guard.js";
import { snapshotFolder } from "../../src/snapshot.js";

let work: string;

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "margin-cli-folder-"));
});

afterAll(() => rmSync(work, { force: true, recursive: true }));

describe("claimDataFolder", () => {
  it("makes a new folder, takes an empty one, and marks both as margin-cli's", () => {
    const fresh = claimDataFolder(join(work, "fresh"));
    const empty = join(work, "empty");

    mkdirSync(empty);

    expect(isMarginCliFolder(fresh)).toBe(true);
    expect(isMarginCliFolder(claimDataFolder(empty))).toBe(true);
    expect(existsSync(join(fresh, "logs"))).toBe(true);
  });

  it("takes a folder a previous margin-cli made, content and all", () => {
    const dir = claimDataFolder(join(work, "again"));

    writeFileSync(join(dir, "chats.db"), "x");
    expect(claimDataFolder(dir)).toBe(dir);
    expect(existsSync(join(dir, "chats.db"))).toBe(true);
  });

  it("refuses a folder with other files in it (no marker), and a live folder, and leaves them as they were", () => {
    const foreign = join(work, "foreign");

    mkdirSync(foreign);
    writeFileSync(join(foreign, "notes.txt"), "mine");

    expect(() => claimDataFolder(foreign)).toThrow(LiveRefusal);
    expect(existsSync(join(foreign, MARKER))).toBe(false);
    expect(() => claimDataFolder(join(homedir(), ".margin", "x"))).toThrow(/live folder/);
  });
});

describe("heldByStore and snapshotFolder", () => {
  it("a folder whose recorded store is this very process is held; one marked clean-exit is not", () => {
    const dir = claimDataFolder(join(work, "held"));

    mkdirSync(join(dir, "watcher"));
    writeFileSync(join(dir, "watcher", "store.pid"), String(process.pid));
    expect(heldByStore(dir)).toBe(true);
    expect(() => snapshotFolder(dir, join(work, "held-copy"))).toThrow(/held by a running store/);
    expect(existsSync(join(work, "held-copy"))).toBe(false);

    writeFileSync(join(dir, "watcher", "clean-exit"), "");
    expect(heldByStore(dir)).toBe(false);
  });

  it("refuses a source margin-cli did not make, a live folder, and a target that is not empty", () => {
    const plain = join(work, "plain");
    const made = claimDataFolder(join(work, "made"));
    const full = join(work, "full");

    mkdirSync(plain);
    mkdirSync(full);
    writeFileSync(join(full, "x"), "x");

    expect(() => snapshotFolder(plain, join(work, "p1"))).toThrow(/not made by margin-cli/);
    expect(() => snapshotFolder(join(homedir(), ".margin"), join(work, "p2"))).toThrow(/live folder/);
    expect(() => snapshotFolder(made, join(homedir(), ".margin", "copy"))).toThrow(/live folder/);
    expect(() => snapshotFolder(made, full)).toThrow(/not empty/);
  });

  it("a copy that fails partway leaves no partial target", () => {
    const src = claimDataFolder(join(work, "unreadable-src"));
    const to = join(work, "partial");

    writeFileSync(join(src, "a.txt"), "a");
    writeFileSync(join(src, "z.txt"), "z");
    chmodSync(join(src, "z.txt"), 0o000);

    try {
      expect(() => snapshotFolder(src, to)).toThrow();
      expect(existsSync(to)).toBe(false);
    } finally {
      chmodSync(join(src, "z.txt"), 0o600);
    }
  });
});
