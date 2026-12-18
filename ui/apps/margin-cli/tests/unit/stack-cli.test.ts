// `margin-cli stack --background-jobs on|off` reaches `startStack` as `backgroundJobs`: no store is started, `startStack` is replaced by a recorder.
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

      return Promise.resolve({ dataDir: "data", home: "home", pid: 1, port: 2, stop: () => Promise.resolve(), url: "http://127.0.0.1:2" });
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
