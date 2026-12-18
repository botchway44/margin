import { describe, expect, it } from "vitest";
import { stackArgs, stackEnv } from "../../src/stack.js";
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
