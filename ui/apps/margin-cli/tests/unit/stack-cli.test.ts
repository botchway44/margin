// `margin-cli stack --background-jobs on|off` reaches `startStack` as `backgroundJobs`: no store is started, `startStack` is replaced by a recorder.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { startStack, type Stack, type StackOptions } from "../../src/stack.js";
import { run } from "../helpers/run.js";

vi.mock("../../src/stack.js", async (original) => ({ ...(await original<typeof import("../../src/stack.js")>()), startStack: vi.fn() }));

const seen: StackOptions[] = [];

beforeEach(() => {
  seen.length = 0;
  vi.mocked(startStack).mockImplementation(
    (options: StackOptions = {}): Promise<Stack> => {
      seen.push(options);

      return Promise.resolve({ dataDir: "data", headlessShell: true, home: "home", pid: 1, port: 2, stop: () => Promise.resolve(), url: "http://127.0.0.1:2" });
    },
  );
});

describe("stack --background-jobs", () => {
  it("off reaches startStack as backgroundJobs false, and the info event says off", async () => {
    const ran = await run(["stack", "--background-jobs", "off"]);

    expect(ran.code).toBe(0);
    expect(seen.map((options) => options.backgroundJobs)).toEqual([false]);
    expect(ran.events[0]).toMatchObject({ command: "stack", data: { backgroundJobs: "off" }, event: "info" });
  });

  it("on, and no flag at all, reach startStack as backgroundJobs true", async () => {
    const on = await run(["stack", "--background-jobs", "on"]);
    const none = await run(["stack"]);

    expect([on.code, none.code]).toEqual([0, 0]);
    expect(seen.map((options) => options.backgroundJobs)).toEqual([true, true]);
    expect(none.events[0]).toMatchObject({ data: { backgroundJobs: "on" } });
  });

  it("the other stack flags still arrive beside it", async () => {
    await run(["stack", "--background-jobs", "off", "--keep", "--data-dir", "d", "--model", "http://127.0.0.1:41001"]);

    expect(seen[0]).toMatchObject({ backgroundJobs: false, dataDir: "d", keep: true, modelUrl: "http://127.0.0.1:41001" });
  });
});

describe("stack --embedding-url", () => {
  it("reaches startStack as embeddingUrl", async () => {
    await run(["stack", "--embedding-url", "http://127.0.0.1:41130"]);

    expect(seen[0]).toMatchObject({ embeddingUrl: "http://127.0.0.1:41130" });
  });
});

describe("the README row for --background-jobs", () => {
  const row = readFileSync(new URL("../../README.md", import.meta.url), "utf8")
    .split("\n")
    .find((line) => line.startsWith("| `stack "));

  it("names the three jobs it skips and says the scheduler is separate", () => {
    expect(row).toContain("exactly three jobs");
    expect(row).toContain("does not cover the scheduler");
    expect(row).toContain("--no-schedule");
    expect(row).not.toContain("every background");
  });

  it("states the precedence: the environment's off wins over --background-jobs on, and the info event prints the value asked for", () => {
    expect(row).toContain("even with `--background-jobs on`");
    expect(row).toContain("not the environment's");
  });
});
