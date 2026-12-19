import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stackArgs, stackEnv, storeSupportsHeadlessShell } from "../../src/stack.js";
import { run } from "../helpers/run.js";

describe("stack --background-jobs", () => {
  it("passes --no-background-jobs and no model when off", () => {
    const args = stackArgs({ backgroundJobs: false }, 41234);

    expect(args).toContain("--no-background-jobs");
    expect(args[args.indexOf("--agent-url") + 1]).toBe("http://127.0.0.1:9");
  });

  it("the default and on are unchanged: no switch is passed", () => {
    expect(stackArgs({}, 41234)).not.toContain("--no-background-jobs");
    expect(stackArgs({ backgroundJobs: true }, 41234)).not.toContain("--no-background-jobs");
  });

  it("a value other than on or off is a usage error", async () => {
    const ran = await run(["stack", "--background-jobs", "maybe"]);

    expect(ran.code).toBe(2);
    expect(ran.stderr).toContain("--background-jobs must be on or off");
  });
});

describe("stack always starts the store's shell in headless mode", () => {
  it("--headless-shell is in the arguments whatever the options are", () => {
    for (const options of [{}, { backgroundJobs: false }, { storeArgs: ["--no-schedule"] }, { modelUrl: "http://127.0.0.1:41001" }]) expect(stackArgs(options, 41234)).toContain("--headless-shell");
  });

  it("the test-only extra home never reaches the store from the caller's environment; only the test seam sets it", () => {
    const base = { MARGIN_HEADLESS_EXTRA_HOME: "/from/the/owner", PATH: "/usr/bin" };

    expect(stackEnv(base, { HOME: "/h" }).MARGIN_HEADLESS_EXTRA_HOME).toBeUndefined();
    expect(stackEnv(base, { HOME: "/h" }).HOME).toBe("/h");
    expect(stackEnv(base, { HOME: "/h" }, "/fake/home").MARGIN_HEADLESS_EXTRA_HOME).toBe("/fake/home");
    expect(base.MARGIN_HEADLESS_EXTRA_HOME).toBe("/from/the/owner");
  });
});

describe("a checkout from before --headless-shell (the benchmark passes --repo)", () => {
  const checkout = (source: string | null): string => {
    const root = mkdtempSync(join(tmpdir(), "margin-cli-old-store-"));

    mkdirSync(join(root, "store", "src", "chatstore"), { recursive: true });

    if (source !== null) writeFileSync(join(root, "store", "src", "chatstore", "server.py"), source);

    return root;
  };

  it("is probed from the store's own source, and an old one is started without the flag, as it always was", () => {
    const old = checkout('parser.add_argument("--no-sandbox", action="store_true")\n');
    const current = checkout('parser.add_argument("--headless-shell", action="store_true")\n');
    const empty = checkout(null);

    try {
      expect(storeSupportsHeadlessShell(old)).toBe(false);
      expect(storeSupportsHeadlessShell(current)).toBe(true);
      expect(storeSupportsHeadlessShell(empty)).toBe(false); // cannot be shown: no flag
      expect(stackArgs({}, 41234, storeSupportsHeadlessShell(old))).not.toContain("--headless-shell");
      expect(stackArgs({}, 41234, storeSupportsHeadlessShell(current))).toContain("--headless-shell");
      expect(stackArgs({ backgroundJobs: false }, 41234, false)).toEqual(stackArgs({ backgroundJobs: false }, 41234, true).filter((a) => a !== "--headless-shell"));
    } finally {
      for (const root of [old, current, empty]) rmSync(root, { force: true, recursive: true });
    }
  });
});
