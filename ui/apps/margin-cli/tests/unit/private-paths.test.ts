// margin-cli carries a narrowed copy of the app's private-path rule. Both run on the same inputs here, so a change to the app's rule turns this red.
import { describe, expect, it } from "vitest";
import { blockedPrivatePaths as appBlocked, isInside as appInside, normalizePath as appNormalize } from "../../../chat/src/lib/utils/folder-scope.js";
import { blockedPrivatePaths, isInside, normalizePath } from "../../src/tools/private-paths.js";

const DATA = "/Users/p/.margin";
const scope = {
  aliases: ["/Users/p/.llama-ui-lab"],
  allowed: [`${DATA}/me`, `${DATA}/workspaces/w1/chats/c1`],
  dataDir: DATA,
  folder: "/Users/p/project",
  home: "/Users/p",
};
const ui = { ...scope, storeAddress: "127.0.0.1:8124" };

const PATHS = [
  "~/.margin/chats.db",
  "~/.margin/me/notes.md",
  "$HOME/.margin/workspaces/w1/chats/c1/notebook/p1.md",
  "${HOME}/.margin/workspaces/w2/chats/c9/x.md",
  "/Users/p/.margin",
  "/Users/p",
  "/",
  "..",
  "../.margin/chats.db",
  "src/main.ts",
  "./notes/../../.margin/me/../chats.db",
  "/Users/p/.llama-ui-lab/chats.db",
  "/Users/p/.llama-ui-lab/me/notes.md",
  "/private/var/x/.margin/x",
  "",
  "   ",
];
const TOOLS = ["read_file", "grep_search", "file_glob_search", "write_file", "exec_shell_command", "notebook_read"];

describe("the narrowed private-path rule equals the app's, for the tools margin-cli has", () => {
  it.each(PATHS)("path %j gives the same decision for every file tool", (path) => {
    for (const tool of ["read_file", "grep_search", "file_glob_search"]) {
      expect(blockedPrivatePaths(tool, { path }, scope), `${tool} ${path}`).toEqual(appBlocked(tool, JSON.stringify({ path }), ui));
    }
  });

  it("a call with no path is not blocked, as in the app", () => {
    for (const tool of ["read_file", "grep_search"]) expect(blockedPrivatePaths(tool, {}, scope)).toEqual(appBlocked(tool, "{}", ui));
  });

  it("a tool that margin-cli does not run is not judged here (the app judges write_file the same way; margin-cli never offers it)", () => {
    expect(TOOLS.filter((t) => blockedPrivatePaths(t, { path: "~/.margin/chats.db" }, scope).length > 0)).toEqual(["read_file", "grep_search", "file_glob_search"]);
  });

  it("the path helpers agree", () => {
    for (const p of PATHS) {
      expect(normalizePath(p, "/Users/p/project", "/Users/p")).toBe(appNormalize(p, "/Users/p/project", "/Users/p"));
      expect(isInside(p, DATA)).toBe(appInside(p, DATA));
    }
  });

  it("blocks the store folder, allows this chat's own files, blocks a search from above (positive controls)", () => {
    expect(blockedPrivatePaths("read_file", { path: "~/.margin/chats.db" }, scope)).toEqual([`${DATA}/chats.db`]);
    expect(blockedPrivatePaths("read_file", { path: "~/.margin/me/notes.md" }, scope)).toEqual([]);
    expect(blockedPrivatePaths("grep_search", { path: "~" }, scope)).toEqual(["/Users/p"]);
    expect(blockedPrivatePaths("read_file", { path: "~" }, scope)).toEqual([]);
  });
});
