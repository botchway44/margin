// The chat's own folder lives inside ~/.margin in the live store: it must open for the file tools, and ONLY it, on a real disk with real links.
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { blockedLivePaths } from "@margin/agent-core";
import { fsPaths } from "../../src/guard.js";

function disk() {
  const root = mkdtempSync(join(tmpdir(), "own-folder-"));
  const live = join(root, ".margin");
  const own = join(live, "chats", "c1", "work");
  const other = join(live, "chats", "c2", "work");

  for (const dir of [own, other, join(root, "elsewhere")]) mkdirSync(dir, { recursive: true });

  writeFileSync(join(live, "chats.db"), "x");
  writeFileSync(join(own, "note.txt"), "x");
  symlinkSync(join(live, "chats.db"), join(own, "to-db"));
  symlinkSync(join(root, "elsewhere"), join(own, "to-elsewhere"));
  symlinkSync(own, join(root, "elsewhere", "back-into-own"));

  return { live, other, own, root, scope: { allowed: own, folder: own, home: root, live: [live] } };
}

const blocked = (tool: string, path: string, scope: ReturnType<typeof disk>["scope"]): boolean => blockedLivePaths(tool, { path }, scope, fsPaths).length > 0;

describe("the chat's own folder in the live data folder, on a real disk", () => {
  it("opens the folder and what is in it, and nothing else of ~/.margin", () => {
    const d = disk();

    expect(blocked("read_file", join(d.own, "note.txt"), d.scope)).toBe(false);
    expect(blocked("write_file", join(d.own, "new.txt"), d.scope)).toBe(false);
    expect(blocked("read_file", join(d.live, "chats.db"), d.scope)).toBe(true);
    expect(blocked("read_file", join(d.other, "x"), d.scope)).toBe(true);
    expect(blocked("grep_search", join(d.live, "chats"), d.scope)).toBe(true);
  });

  it("a link inside the folder to the live data is blocked, a link to an ordinary folder is not a live hit", () => {
    const d = disk();

    expect(blocked("read_file", join(d.own, "to-db"), d.scope)).toBe(true);
    expect(blocked("read_file", join(d.own, "to-elsewhere", "x"), d.scope)).toBe(false);
  });
});
