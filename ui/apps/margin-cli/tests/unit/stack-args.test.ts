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

describe("stack --embedding-url", () => {
  it("is passed to the store as --embedding-url, like --summary-url", () => {
    const args = stackArgs({ embeddingUrl: "http://127.0.0.1:41130" }, 41234);

    expect(args[args.indexOf("--embedding-url") + 1]).toBe("http://127.0.0.1:41130");
    expect(stackArgs({}, 41234)).not.toContain("--embedding-url");
  });

  it("refuses a live port before anything starts, exit 4", async () => {
    for (const port of [8123, 8124, 6026, 8888]) {
      const ran = await run(["stack", "--embedding-url", `http://127.0.0.1:${port}`]);

      expect(ran.code, String(port)).toBe(4);
      expect(ran.stderr).toContain("live port");
      expect(ran.stderr).toContain("--embedding-url");
    }
  });
});

describe("the environment the store receives", () => {
  it("keeps MARGIN_SEARCH and sets the stack's own HOME, data folder and uv cache", () => {
    const env = stackEnv({ MARGIN_SEARCH: "hybrid", HOME: "/real" }, "/h", "/d", "/u");

    expect(env).toMatchObject({ HOME: "/h", MARGIN_DATA_DIR: "/d", MARGIN_SEARCH: "hybrid", UV_CACHE_DIR: "/u" });
  });
});
