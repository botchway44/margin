import { describe, expect, it } from "vitest";
import { stackArgs } from "../../src/stack.js";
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
