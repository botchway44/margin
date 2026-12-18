// margin-cli and the app judge a file call's path with ONE function (@margin/agent-core folder-scope.ts). The app's file holds no rule of its own, and
// margin-cli's wiring (typed path plus where the disk leads it) gives the hand-worked decisions below. Fake store folder, nothing under it exists.
import { blockedPrivatePathsResolved, isInside, normalizeFolderPath } from "@margin/agent-core";
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fsPaths, real } from "../../src/guard.js";

const DATA = "/Users/p/.margin";
const scope = {
  aliases: ["/Users/p/.llama-ui-lab"],
  allowed: [`${DATA}/me`, `${DATA}/workspaces/w1/chats/c1`],
  dataDir: DATA,
  folder: "/Users/p/project",
  home: "/Users/p",
};

const BLOCKED: [string, string][] = [
  ["~/.margin/chats.db", `${DATA}/chats.db`],
  ["${HOME}/.margin/workspaces/w2/chats/c9/x.md", `${DATA}/workspaces/w2/chats/c9/x.md`],
  ["/Users/p/.margin", DATA],
  ["../.margin/chats.db", `${DATA}/chats.db`],
  ["./notes/../../.margin/me/../chats.db", `${DATA}/chats.db`],
  ["/Users/p/.llama-ui-lab/chats.db", `${DATA}/chats.db`],
];
const ALLOWED = ["~/.margin/me/notes.md", "$HOME/.margin/workspaces/w1/chats/c1/notebook/p1.md", "src/main.ts", "", "   ", "/Users/p/.llama-ui-lab/me/notes.md", "~"];

describe("margin-cli's file-call judgement", () => {
  it.each(BLOCKED)("%j is blocked for a read and for both searches: %s", (path, shown) => {
    for (const tool of ["read_file", "grep_search", "file_glob_search"]) expect(blockedPrivatePathsResolved(tool, path, scope, fsPaths), `${tool} ${path}`).toEqual([shown]);
  });

  it.each(ALLOWED)("%j is not blocked for a read", (path) => {
    expect(blockedPrivatePathsResolved("read_file", path, scope, fsPaths)).toEqual([]);
  });

  it("a search from the home folder or the root is blocked (it would walk into the store folder), a read of the home folder is not", () => {
    expect(blockedPrivatePathsResolved("grep_search", "~", scope, fsPaths)).toEqual(["/Users/p"]);
    expect(blockedPrivatePathsResolved("file_glob_search", "/", scope, fsPaths)).toEqual(["/"]);
    expect(blockedPrivatePathsResolved("read_file", "~", scope, fsPaths)).toEqual([]);
  });

  it("a call with no path is not blocked", () => {
    for (const tool of ["read_file", "grep_search"]) expect(blockedPrivatePathsResolved(tool, undefined, scope, fsPaths)).toEqual([]);
  });

  it("the path helpers", () => {
    expect(normalizeFolderPath("../x", "/Users/p/project", "/Users/p")).toBe("/Users/p/x");
    expect(isInside("/Users/p/.margin/me", DATA)).toBe(true);
  });
});

describe("there is one private-path rule", () => {
  it("the app's folder-scope file holds no rule of its own: it only re-exports the core's", () => {
    const text = readFileSync(join(import.meta.dirname, "../../../chat/src/lib/utils/folder-scope.ts"), "utf8");

    expect(text).toMatch(/from '@margin\/agent-core'/);
    expect(text).not.toMatch(/\bfunction\b|=>/);
  });
});

describe("where the disk leads a path (the CLI's stricter mode)", () => {
  const base = real(mkdtempSync(join(tmpdir(), "private-paths-")));
  const store = join(base, "store");
  const project = join(base, "project");

  mkdirSync(join(store, "me"), { recursive: true });
  mkdirSync(project);
  writeFileSync(join(store, "chats.db"), "db");
  symlinkSync(store, join(project, "shortcut"));
  symlinkSync(join(store, "me"), join(project, "mine"));

  const real_scope = { allowed: [join(store, "me")], dataDir: store, folder: project, home: base };

  it("a link in the opened folder into the store folder is blocked, though the typed path looks harmless", () => {
    expect(blockedPrivatePathsResolved("read_file", "shortcut/chats.db", real_scope, fsPaths)).toEqual([normalizeFolderPath(join(store, "chats.db"), "/", null)]);
    expect(blockedPrivatePathsResolved("read_file", "shortcut/chats.db", real_scope, null)).toEqual([]);
  });

  it("a link to what the chat may read stays readable", () => {
    expect(blockedPrivatePathsResolved("read_file", "mine", real_scope, fsPaths)).toEqual([]);
  });

  it("link/.. is the folder above what the link points to: a search from there would walk into the store folder", () => {
    expect(blockedPrivatePathsResolved("grep_search", "shortcut/..", real_scope, fsPaths)).toEqual([normalizeFolderPath(base, "/", null)]);
    expect(blockedPrivatePathsResolved("grep_search", "shortcut/..", real_scope, null)).toEqual([]);
  });
});
