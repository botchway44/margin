// `chats` on the command line: the usage errors, the refusals (exit 4), the plain JSON-lines output, and the throwaway stack of --data-dir (stopped on every exit path).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { startStack, type Stack, type StackOptions } from "../../src/stack.js";
import { fakeChatsFetch, manyChats } from "../helpers/chats-fake.js";
import { run } from "../helpers/run.js";

vi.mock("../../src/stack.js", async (original) => ({ ...(await original<typeof import("../../src/stack.js")>()), startStack: vi.fn() }));

const seen: StackOptions[] = [];
let stopped = 0;

beforeEach(() => {
  seen.length = 0;
  stopped = 0;
  vi.mocked(startStack).mockImplementation((options: StackOptions = {}): Promise<Stack> => {
    seen.push(options);

    return Promise.resolve({ dataDir: "data", headlessShell: true, home: "home", pid: 1, port: 41999, stop: () => Promise.resolve(void stopped++), url: "http://127.0.0.1:41999" });
  });
});

const HOSTILE = "\x1b]52;c;aGVsbG8=\x07\x1b[2Jevil\u202e";

describe("chats: plain output", () => {
  it("prints one JSON line per chat of the first page, names cleaned, private marked", async () => {
    const fake = fakeChatsFetch({ chats: [{ id: "a", lastModified: 9, name: HOSTILE, workspaceId: "w" }, { id: "b", lastModified: 8, name: "beta" }], prefs: ["b"], workspaces: [{ id: "w", name: "P" }] });
    const ran = await run(["chats", "--store", "http://127.0.0.1:41999", "--plain"], { fetchImpl: fake.fetch });

    expect(ran.code).toBe(0);
    expect(ran.events).toEqual([
      { id: "a", lastModified: 9, name: "evil", private: false, workspace: "P" },
      { id: "b", lastModified: 8, name: "beta", private: true, workspace: "" },
    ]);
    expect(ran.stdout).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202e]/);
    expect(fake.calls.every((c) => c.method === "GET")).toBe(true);
  });

  it("with no terminal the plain output is used even without --plain, and --json is the same", async () => {
    const a = await run(["chats", "--store", "http://127.0.0.1:41999"], { fetchImpl: fakeChatsFetch({ chats: manyChats(3) }).fetch });
    const b = await run(["chats", "--store", "http://127.0.0.1:41999", "--json"], { fetchImpl: fakeChatsFetch({ chats: manyChats(3) }).fetch });

    expect([a.events.length, b.events.length]).toEqual([3, 3]);
  });

  it("the default store is the live one, 127.0.0.1:8124, and only the fake is asked", async () => {
    const fake = fakeChatsFetch({ chats: manyChats(1) });
    const ran = await run(["chats", "--plain"], { fetchImpl: fake.fetch });

    expect(ran.code).toBe(0);
    expect(seen).toEqual([]);
  });

  it("an unreachable store is a failure with a clear line, not a crash", async () => {
    const ran = await run(["chats", "--store", "http://127.0.0.1:41999", "--plain"], { fetchImpl: () => Promise.reject(new TypeError("fetch failed")) });

    expect(ran.code).toBe(1);
    expect(ran.stderr).toContain("did not answer");
  });
});

describe("chats: usage and refusals", () => {
  it("--store and --data-dir together is a usage error", async () => {
    const ran = await run(["chats", "--store", "http://127.0.0.1:41999", "--data-dir", "d"], { fetchImpl: fakeChatsFetch({ chats: [] }).fetch });

    expect(ran.code).toBe(2);
    expect(ran.stderr).toContain("one");
  });

  it.each(["http://10.0.0.5:9000", "http://example.com:8124", "https://127.0.0.1:41999"])("%s is refused with exit 4 and nothing is requested", async (url) => {
    const fake = fakeChatsFetch({ chats: [] });
    const ran = await run(["chats", "--store", url, "--plain"], { fetchImpl: fake.fetch });

    expect(ran.code).toBe(4);
    expect(fake.calls).toEqual([]);
  });
});

describe("chats --data-dir", () => {
  it("starts a stack on the folder with background jobs off, reads it, and stops it", async () => {
    const fake = fakeChatsFetch({ chats: manyChats(2) });
    const ran = await run(["chats", "--data-dir", "kept", "--plain"], { fetchImpl: fake.fetch });

    expect(ran.code).toBe(0);
    expect(seen).toEqual([{ backgroundJobs: false, dataDir: "kept", keep: true }]);
    expect(stopped).toBe(1);
    expect(ran.events.length).toBe(2);
  });

  it("stops the stack when the read fails", async () => {
    const ran = await run(["chats", "--data-dir", "kept", "--plain"], { fetchImpl: () => Promise.reject(new TypeError("fetch failed")) });

    expect(ran.code).toBe(1);
    expect(stopped).toBe(1);
  });
});
