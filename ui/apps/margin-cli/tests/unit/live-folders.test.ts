// The owner's live Margin data is never reachable by a file tool, and never a place margin-cli writes to. Only FAKE live folders are used here.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LIVE_PORTS, LiveRefusal, refuseInside, refuseLiveUrl } from "../../src/guard.js";
import { refuseMainClone } from "../../src/stack.js";
import { blockedLivePaths as blockedLive, type LiveScope } from "@margin/agent-core";
import { fsPaths } from "../../src/guard.js";
import { run } from "../helpers/run.js";

const blockedLivePaths = (tool: string, args: { path?: string }, scope: LiveScope) => blockedLive(tool, args, scope, fsPaths);

const live = ["/Users/p/.margin", "/Users/p/Library/Application Support/Margin"];
const scope = { folder: "/work/chat", home: "/Users/p", live };

describe("the live-data block of the file tools", () => {
  it.each([
    ["read_file", "~/.margin/chats.db"],
    ["read_file", "/Users/p/.margin/me/notes.md"],
    ["read_file", "$HOME/.margin/x"],
    ["write_file", "~/.margin/prefs.json"],
    ["edit_file", "../../Users/p/.margin/x"],
    ["grep_search", "~"],
    ["grep_search", "/"],
    ["file_glob_search", "/Users/p"],
    ["read_file", "/Users/p/Library/Application Support/Margin/Cache/x"],
    ["grep_search", "/Users/p/.margin"],
  ])("%s on %j is blocked", (tool, path) => {
    expect(blockedLivePaths(tool, { path }, scope)).toHaveLength(1);
  });

  it.each([
    ["read_file", "notes.md"],
    ["read_file", "/work/chat/sub/x.txt"],
    ["read_file", "~"],
    ["read_file", "/Users/p/Documents/x.txt"],
    ["grep_search", "/Users/p/Documents"],
    ["notebook_read", "~/.margin/x"],
  ])("%s on %j is not", (tool, path) => {
    expect(blockedLivePaths(tool, { path }, scope)).toEqual([]);
  });

  it("a search with no path starts in the folder, which is blocked when the folder is a live one", () => {
    expect(blockedLivePaths("grep_search", {}, { ...scope, folder: "/Users/p/.margin" })).toHaveLength(1);
    expect(blockedLivePaths("grep_search", {}, scope)).toEqual([]);
  });
});

describe("the live ports and folders", () => {
  it("lists all four ports the app keeps for itself (browser/local_guard.py has them too)", () => {
    expect([...LIVE_PORTS].sort()).toEqual([6026, 8123, 8124, 8888]);

    for (const port of [6026, 8888]) expect(() => refuseLiveUrl(`http://127.0.0.1:${port}`, "the store")).toThrow(LiveRefusal);
  });

  it("--folder and --dump-requests inside a live folder are refused before anything is sent", async () => {
    const fakeLive = mkdtempSync(join(tmpdir(), "fake-live-"));
    const base = ["ask", "--store", "http://127.0.0.1:41000", "--model", "http://127.0.0.1:41001", "--conv", "c", "--question", "q"];

    for (const flag of ["--folder", "--dump-requests"]) {
      const ran = await run([...base, flag, join(fakeLive, "inside")], { liveFolders: [fakeLive] });

      expect(ran.code, flag).toBe(4);
      expect(ran.stderr).toContain("live folder");
      expect(ran.stdout).toBe("");
    }

    expect(() => refuseInside("/elsewhere", "--folder", [fakeLive])).not.toThrow();
  });

  it("--repo must not be a main clone", () => {
    const main = mkdtempSync(join(tmpdir(), "clone-"));
    const worktree = mkdtempSync(join(tmpdir(), "worktree-"));

    mkdirSync(join(main, ".git"));
    writeFileSync(join(main, ".git", "HEAD"), "ref: refs/heads/main\n");
    writeFileSync(join(worktree, ".git"), "gitdir: /somewhere/.git/worktrees/x\n");

    expect(() => refuseMainClone(main)).toThrow(/main clone/);
    expect(() => refuseMainClone(worktree)).not.toThrow();
  });
});
