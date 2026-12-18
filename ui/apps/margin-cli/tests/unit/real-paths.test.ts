// Where a path REALLY leads: links followed at every step, the real case, `link/..` as the disk walks it. Only temp folders and a FAKE live folder.
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ignoredSettings } from "../../src/run-options.js";
import { real, realWalk, refuseInside, treeLeadsInto } from "../../src/guard.js";
import { blockedLivePaths as blockedLive, type LiveScope } from "@margin/agent-core";
import { fsPaths } from "../../src/guard.js";

const blockedLivePaths = (tool: string, args: { path?: string }, scope: LiveScope) => blockedLive(tool, args, scope, fsPaths);

const base = real(mkdtempSync(join(tmpdir(), "real-paths-")));
const live = join(base, "home", ".margin");
const project = join(base, "project");

mkdirSync(join(live, "sub"), { recursive: true });
mkdirSync(project);
writeFileSync(join(live, "secret.txt"), "s");
symlinkSync(live, join(project, "dirlink"));
symlinkSync(join(live, "secret.txt"), join(project, "filelink.txt"));
mkdirSync(join(base, "clean"));

const scope = { folder: project, home: join(base, "home"), live: [live] };

describe("realWalk", () => {
  it("follows a link at every step and takes `..` after a link from the link's target", () => {
    expect(realWalk("dirlink/secret.txt", project, null)).toBe(join(live, "secret.txt"));
    expect(realWalk("dirlink/..", project, null)).toBe(join(base, "home"));
    expect(realWalk("~/.margin/sub", project, join(base, "home"))).toBe(join(live, "sub"));
  });

  it("gives the case the disk keeps", () => {
    expect(realWalk(join(base, "HOME", ".MARGIN", "sub"), project, null)).toBe(join(live, "sub"));
    expect(real(join(base, "HOME", ".MARGIN", "not-made-yet", "x"))).toBe(join(live, "not-made-yet", "x"));
  });
});

describe("the live block, by where the disk leads", () => {
  it.each([
    ["read_file", join(project, "filelink.txt")],
    ["read_file", join(project, "dirlink", "secret.txt")],
    ["write_file", join(project, "dirlink", "new.txt")],
    ["edit_file", join(project, "dirlink", "secret.txt")],
    ["grep_search", join(project, "dirlink")],
    ["grep_search", `${project}/dirlink/..`],
    ["read_file", join(base, "HOME", ".MARGIN", "secret.txt")],
    ["grep_search", join(base, "HOME")],
    ["write_file", join(base, "HOME", ".MARGIN", "x.txt")],
  ])("%s on %j is blocked", (tool, path) => {
    expect(blockedLivePaths(tool, { path }, scope)).toHaveLength(1);
  });

  it("a search of a folder that only HOLDS a link into the live folder is blocked; a clean folder is not", () => {
    expect(blockedLivePaths("grep_search", { path: project }, scope)).toHaveLength(1);
    expect(blockedLivePaths("grep_search", { path: join(base, "clean") }, scope)).toEqual([]);
    expect(treeLeadsInto(project, [live])).toBe(true);
    expect(treeLeadsInto(join(base, "clean"), [live])).toBe(false);
  });

  it("flags in another case are the same folder", () => {
    expect(() => refuseInside(join(base, "HOME", ".MARGIN", "dumpdir"), "--dump-requests", [live])).toThrow(/live folder/);
  });
});

describe("settings the CLI does not honour", () => {
  it("compactionUseSummaryModel: false is said, not silently dropped", () => {
    expect(ignoredSettings({ compactionUseSummaryModel: false })).toEqual([expect.objectContaining({ event: "setting_ignored", setting: "compactionUseSummaryModel" })]);
    expect(ignoredSettings({})).toEqual([]);
  });
});
