// C-491: `margin chats` -> Enter continues the chat in the terminal. The picker is replaced by a stand-in that "chooses" an id; everything after it is real: the
// command layer, the live attach (token file, ONE grant, the existence check), the kept stack, `--store`. `runChat` is recorded instead of run.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// cli.js first: it loads the chat command, which must see the mocked chat.js (the other order loads chat.js while cli.js is half made)
import { runCli, type CliDeps } from "../../src/cli.js";
import { Flags } from "../../src/args.js";
import { runChatCommand } from "../../src/chat-command.js";
import type { ChatDeps } from "../../src/chat.js";
import { runChat } from "../../src/chat.js";
import { pickChat } from "../../src/chats/run.js";
import { issueLiveStoreGrant, LiveStoreGrant } from "../../src/guard.js";
import { startStack, type Stack, type StackOptions } from "../../src/stack.js";
import { askStore, type AskStore } from "../helpers/ask-store.js";
import { msg } from "../helpers/chats-fake.js";
import { startLiveChat, type LiveChat } from "../helpers/live-chat.js";
import type { JsonObject } from "../../src/json.js";

vi.mock("../../src/chats/run.js", () => ({ pickChat: vi.fn(), runChatsScreen: vi.fn() }));
const chat = vi.hoisted(() => ({ runChat: vi.fn(async () => 0) }));

vi.mock("../../src/chat.js", async (original) => ({ ...(await original<typeof import("../../src/chat.js")>()), runChat: chat.runChat }));
vi.mock("../../src/stack.js", async (original) => ({ ...(await original<typeof import("../../src/stack.js")>()), startStack: vi.fn() }));
vi.mock("../../src/guard.js", async (original) => {
  const real = await original<typeof import("../../src/guard.js")>();

  return { ...real, issueLiveStoreGrant: vi.fn(real.issueLiveStoreGrant) };
});

const HOSTILE = "\x1b]52;c;aGVsbG8=\x07\x1b[2Jevil‮liar\r\x1b]0;title\x07";
const seen = (): ChatDeps[] => vi.mocked(runChat).mock.calls.map(([options]) => options);
let grantsWhenPicked = -1;
let current: LiveChat | undefined;
let store: AskStore | undefined;
const stackOptions: StackOptions[] = [];
let stops = 0;
let stackEnded = -1;

function choose(id: string | null): void {
  vi.mocked(pickChat).mockImplementation(async () => {
    grantsWhenPicked = vi.mocked(issueLiveStoreGrant).mock.calls.length;

    return { chosen: id, exit: 0 };
  });
}

function terminal(extra: Partial<CliDeps> = {}): CliDeps & { err: (t: string) => void } {
  return { env: {}, err: () => undefined, out: () => undefined, stdin: new PassThrough(), stdinIsTTY: true, stdout: process.stdout, stdoutIsTTY: true, untilStopped: () => Promise.resolve(), ...extra };
}

function putChat(tables: AskStore["tables"], id: string): void {
  tables.put("conversations", { currNode: "m2", cwd: "/x", id, lastModified: 5, name: "an old chat" });
  tables.put("messages", { children: ["m1"], content: "", convId: id, id: "root", parent: null, role: "system", timestamp: 1, toolCalls: "", type: "root" });
  tables.put("messages", { children: ["m2"], content: "q", convId: id, id: "m1", parent: "root", role: "user", timestamp: 2, toolCalls: "", type: "text" });
  tables.put("messages", { children: [], content: "a", convId: id, id: "m2", parent: "m1", role: "assistant", timestamp: 3, toolCalls: "", type: "text" });
}

const many = (n: number): JsonObject[] => Array.from({ length: n }, (_, i) => msg(i % 2 === 0 ? "user" : "assistant", `message ${i + 1}`, { id: `x${i}` }));
const route = (id: string, items: JsonObject[]) => ({ [`GET /api/conversations/${id}/messages`]: { body: { hasMore: false, items, nextCursor: null } } });

beforeEach(() => {
  vi.mocked(pickChat).mockReset();
  vi.mocked(runChat).mockClear();
  vi.mocked(issueLiveStoreGrant).mockClear();
  stackOptions.length = 0;
  stops = 0;
  stackEnded = -1;
  grantsWhenPicked = -1;
  vi.mocked(startStack).mockImplementation(async (options: StackOptions = {}): Promise<Stack> => {
    stackOptions.push(options);

    return { dataDir: "kept", headlessShell: true, home: "h", pid: 1, port: 1, stop: async () => void (stops++, (stackEnded = vi.mocked(runChat).mock.calls.length)), url: store?.store.url ?? "http://127.0.0.1:1" };
  });
});

afterEach(async () => {
  await current?.close();
  await store?.store.close();
  current = undefined;
  store = undefined;
});

describe("the live store (no flag)", () => {
  it("runs the chat path with --conv <id> on the live store; the grant is made once, by the chat path, after the picker is gone", async () => {
    current = await startLiveChat({ overrides: route("old", many(3)) });
    putChat(current.live.fake.tables, "old");
    choose("old");

    const errs: string[] = [];
    const code = await runCli(["chats"], terminal({ cwd: current.proj, err: (t) => void errs.push(t), home: current.home, liveFolders: [current.data] }));

    expect(code, errs.join("")).toBe(0);
    expect(pickChat).toHaveBeenCalledTimes(1);
    expect(grantsWhenPicked).toBe(0);
    expect(issueLiveStoreGrant).toHaveBeenCalledTimes(1);
    expect(seen()).toHaveLength(1);
    expect(seen()[0]?.flags.string("conv")).toBe("old");
    expect(seen()[0]?.storeUrl).toBe("http://127.0.0.1:8124");
    expect(seen()[0]?.live).toBe(true);
    expect(seen()[0]?.deps.liveStoreGrant).toBeInstanceOf(LiveStoreGrant);
    expect(seen()[0]?.history?.map((l) => l.text)).toEqual(["message 1", "message 2", "message 3"]);
    expect(stackOptions).toEqual([]);
  });

  it("MARGIN_STORE_URL names the store the picker reads, which is the one the chat path would use", async () => {
    const read: string[] = [];

    vi.mocked(pickChat).mockImplementation(async (reader) => {
      read.push(reader.url);

      return { chosen: null, exit: 0 };
    });
    await runCli(["chats"], terminal({ env: { MARGIN_STORE_URL: "http://127.0.0.1:41999" } }));
    await runCli(["chats"], terminal());
    expect(read).toEqual(["http://127.0.0.1:41999", "http://127.0.0.1:8124"]);
  });

  it("a chat deleted meanwhile: a clear refusal (exit 4), no chat is made, the picker did not crash", async () => {
    current = await startLiveChat();
    choose("gone");

    const errors: string[] = [];
    const code = await runCli(["chats"], terminal({ cwd: current.proj, err: (t) => void errors.push(t), home: current.home, liveFolders: [current.data] }));

    expect(code).toBe(4);
    expect(errors.join("")).toContain("no chat gone in Margin");
    expect(seen()).toEqual([]);
    expect(current.live.fake.tables.table("conversations").size).toBe(0);
  });

  it("the usual refusals still apply (no token file: start Margin first), and no grant is made", async () => {
    current = await startLiveChat({ token: null });
    choose("old");

    const errors: string[] = [];

    expect(await runCli(["chats"], terminal({ cwd: current.proj, err: (t) => void errors.push(t), home: current.home, liveFolders: [current.data] }))).toBe(4);
    expect(errors.join("")).toContain("start Margin first");
    expect(issueLiveStoreGrant).not.toHaveBeenCalled();
    expect(seen()).toEqual([]);
  });

  it("quitting the picker without a choice ends there: no chat, no grant", async () => {
    current = await startLiveChat();
    choose(null);

    expect(await runCli(["chats"], terminal({ cwd: current.proj, home: current.home, liveFolders: [current.data] }))).toBe(0);
    expect(seen()).toEqual([]);
    expect(issueLiveStoreGrant).not.toHaveBeenCalled();
    expect(current.live.attempts).toEqual([]);
  });

  it("an id the reader would not put in a request cannot be continued, even if the picker handed it back", async () => {
    current = await startLiveChat();
    choose("a/b");

    const errors: string[] = [];

    expect(await runCli(["chats"], terminal({ cwd: current.proj, err: (t) => void errors.push(t), home: current.home, liveFolders: [current.data] }))).not.toBe(0);
    expect(errors.join("")).toContain("id");
    expect(seen()).toEqual([]);
    expect(issueLiveStoreGrant).not.toHaveBeenCalled();
  });
});

describe("--data-dir / --own-store DIR: the kept stack the picker holds", () => {
  it.each(["--data-dir", "--own-store"])("%s: the SAME stack is used for the chat (one stack, started once, stopped once, after the chat ends)", async (flag) => {
    store = await askStore("/x", route("old", many(2)));
    putChat(store.tables, "old");
    choose("old");

    const code = await runCli(["chats", flag, "kept"], terminal());

    expect(code).toBe(0);
    expect(stackOptions).toEqual([{ backgroundJobs: false, dataDir: "kept", keep: true }]);
    expect(seen()).toHaveLength(1);
    expect(seen()[0]?.storeUrl).toBe(store.store.url);
    expect(seen()[0]?.flags.string("conv")).toBe("old");
    expect(seen()[0]?.live).toBeFalsy();
    expect(seen()[0]?.deps.liveStoreGrant).toBeUndefined();
    expect(seen()[0]?.history).toHaveLength(2);
    expect(stops).toBe(1);
    expect(stackEnded).toBe(1);
    expect(issueLiveStoreGrant).not.toHaveBeenCalled();
  });

  it("a chat that is not in the kept store: refused with words, the stack is still stopped once", async () => {
    store = await askStore("/x");
    choose("nope");

    const errors: string[] = [];
    const code = await runCli(["chats", "--data-dir", "kept"], terminal({ err: (t) => void errors.push(t) }));

    expect(code).not.toBe(0);
    expect(errors.join("")).toContain("no chat nope in Margin");
    expect(seen()).toEqual([]);
    expect(stops).toBe(1);
  });

  it("when the chat fails, the stack is still stopped once", async () => {
    store = await askStore("/x", route("old", many(1)));
    putChat(store.tables, "old");
    choose("old");
    vi.mocked(runChat).mockRejectedValueOnce(new Error("boom"));

    expect(await runCli(["chats", "--data-dir", "kept"], terminal())).toBe(1);
    expect(stops).toBe(1);
  });
});

describe("--store URL: a running stack", () => {
  it("the chat runs against that same URL with --conv <id>, no stack is started and no grant is made", async () => {
    store = await askStore("/x", route("old", many(2)));
    putChat(store.tables, "old");
    choose("old");

    const errs: string[] = [];

    expect(await runCli(["chats", "--store", store.store.url], terminal({ err: (t) => void errs.push(t) })), errs.join("")).toBe(0);
    expect(seen()).toHaveLength(1);
    expect(seen()[0]?.storeUrl).toBe(store.store.url);
    expect(seen()[0]?.flags.string("conv")).toBe("old");
    expect(seen()[0]?.deps.liveStoreGrant).toBeUndefined();
    expect(stackOptions).toEqual([]);
    expect(issueLiveStoreGrant).not.toHaveBeenCalled();
  });

  it("a live port named with --store is read-only: continuing is refused (exit 4) like `chat --store` is", async () => {
    choose("old");

    const errors: string[] = [];

    expect(await runCli(["chats", "--store", "http://127.0.0.1:6026"], terminal({ err: (t) => void errors.push(t) }))).toBe(4);
    expect(errors.join("")).toContain("live port");
    expect(seen()).toEqual([]);
  });
});

describe("--plain, --json and no terminal are unchanged", () => {
  it("print the JSON lines, never start the picker or a chat", async () => {
    const out: string[] = [];
    const fetchImpl = async (input: string | URL | Request): Promise<Response> => {
      const path = new URL(String(input)).pathname;

      return new Response(JSON.stringify(path === "/api/conversations" ? { hasMore: false, items: [{ id: "a", lastModified: 1, name: "one" }] } : {}), { headers: { "content-type": "application/json" }, status: 200 });
    };

    expect(await runCli(["chats", "--store", "http://127.0.0.1:41999", "--plain"], terminal({ fetchImpl, out: (t) => void out.push(t) }))).toBe(0);
    expect(await runCli(["chats", "--store", "http://127.0.0.1:41999", "--json"], terminal({ fetchImpl, out: (t) => void out.push(t) }))).toBe(0);
    expect(await runCli(["chats", "--store", "http://127.0.0.1:41999"], terminal({ fetchImpl, out: (t) => void out.push(t), stdinIsTTY: false }))).toBe(0);
    expect(out.join("").split("\n").filter(Boolean)).toHaveLength(3);
    expect(pickChat).not.toHaveBeenCalled();
    expect(runChat).not.toHaveBeenCalled();
  });
});

describe("the context shown on attach", () => {
  it("is the last 20 messages (oldest first), and is clean", async () => {
    store = await askStore("/x", route("old", [...many(30), msg("assistant", HOSTILE)]));
    putChat(store.tables, "old");
    choose("old");
    await runCli(["chats", "--store", store.store.url], terminal());

    const lines = seen()[0]?.history ?? [];

    expect(lines).toHaveLength(20);
    expect(lines.at(0)?.text).toBe("message 12");
    expect(lines.at(-1)?.text).toBe("evilliar");
    expect(JSON.stringify(lines)).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f-\x9f‮]|\\u001b|\\u0007/);
  });

  it("is read with GET only, and never with a token", async () => {
    store = await askStore("/x", route("old", many(2)));
    putChat(store.tables, "old");
    choose("old");
    await runCli(["chats", "--store", store.store.url], terminal());

    const reads = store.store.seen.filter((s) => s.path.startsWith("/api/conversations/old/messages"));

    expect(reads.length).toBeGreaterThan(0);
    expect(reads.every((s) => s.method === "GET" && s.headers["x-margin-ui"] === undefined)).toBe(true);
  });
});

describe("the picker never has a grant", () => {
  const src = join(import.meta.dirname, "..", "..", "src");
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(dir, entry.name)) : entry.name.endsWith(".ts") || entry.name.endsWith(".tsx") ? [join(dir, entry.name)] : []));

  it("no file of the picker (src/chats) mentions a grant, the token reader, or the token header", () => {
    for (const file of files(join(src, "chats"))) expect(readFileSync(file, "utf8"), file).not.toMatch(/grant|readUiToken|issueLive|x-margin-ui/i);
  });

  it("only guard.ts defines a grant and only chat-command.ts issues one; nothing in the picker or the continue step does", () => {
    const mentions = (needle: string): string[] => files(src).filter((file) => readFileSync(file, "utf8").includes(needle)).map((file) => file.slice(src.length + 1));

    expect(mentions("issueLiveStoreGrant(").sort()).toEqual(["chat-command.ts", "guard.ts"]);
    expect(mentions("new LiveStoreGrant(")).toEqual(["guard.ts"]);
    expect(mentions("liveStoreGrant").sort()).toEqual(["ask.ts", "chat-command.ts", "cli.ts", "guard.ts", "store-client.ts"].sort().filter((f) => mentions("liveStoreGrant").includes(f)));
    expect(mentions("liveStoreGrant")).not.toContain("chats/continue.ts");
  });
});

describe("the start folder, the model and the picker's flags", () => {
  it("from the home folder the live Enter is refused and the words name the flags `chats` takes", async () => {
    current = await startLiveChat();
    choose("old");

    const errors: string[] = [];

    expect(await runCli(["chats"], terminal({ cwd: current.home, err: (t) => void errors.push(t), home: current.home, liveFolders: [current.data] }))).toBe(4);
    expect(errors.join("")).toContain("margin chats --no-cwd");
    expect(errors.join("")).toContain("margin chats --folder DIR");
    expect(seen()).toEqual([]);
  });

  it("--no-cwd, --folder DIR and --model URL reach the continued chat", async () => {
    current = await startLiveChat({ overrides: route("old", many(1)) });
    putChat(current.live.fake.tables, "old");
    choose("old");

    const base = { cwd: current.home, home: current.home, liveFolders: [current.data] };

    expect(await runCli(["chats", "--no-cwd", "--model", "http://127.0.0.1:41000"], terminal(base))).toBe(0);
    expect(seen()[0]?.flags.boolean("no-cwd")).toBe(true);
    expect(seen()[0]?.flags.string("model")).toBe("http://127.0.0.1:41000");
    expect(seen()[0]?.flags.string("conv")).toBe("old");
    expect(await runCli(["chats", "--folder", current.proj], terminal(base))).toBe(0);
    expect(seen()[1]?.flags.string("folder")).toBe(current.proj);
    expect(seen()[1]?.flags.boolean("no-cwd")).toBe(false);
  });

  it("the flags are passed on unchanged to a chat on a running stack", async () => {
    store = await askStore("/x", route("old", many(1)));
    putChat(store.tables, "old");
    choose("old");
    expect(await runCli(["chats", "--store", store.store.url, "--no-cwd", "--model", "http://127.0.0.1:41000"], terminal())).toBe(0);
    expect(seen()[0]?.flags.boolean("no-cwd")).toBe(true);
    expect(seen()[0]?.flags.string("model")).toBe("http://127.0.0.1:41000");
  });
});

describe("a folder name is never taken from the next flag", () => {
  it.each([
    [["chats", "--own-store", "--plain"]],
    [["chats", "--data-dir", "--plain"]],
    [["chats", "--own-store=--plain"]],
    [["chat", "--data-dir", "--plain"]],
    [["chat", "--own-store=--plain"]],
  ])("%j is a usage error and no stack (so no folder) is made", async (argv) => {
    const errors: string[] = [];

    expect(await runCli(argv, terminal({ err: (t) => void errors.push(t) }))).toBe(2);
    expect(startStack).not.toHaveBeenCalled();
    expect(errors.join("")).toMatch(/DIR|folder/);
  });

  it("chats --own-store with no folder at all is a usage error (chat's own-store alone means a temporary folder, chats has nothing to read there)", async () => {
    expect(await runCli(["chats", "--own-store"], terminal())).toBe(2);
    expect(startStack).not.toHaveBeenCalled();
  });

  it("MARGIN_STORE_URL together with --store or --data-dir is a usage error, as on chat", async () => {
    const env = { MARGIN_STORE_URL: "http://127.0.0.1:41999" };

    expect(await runCli(["chats", "--store", "http://127.0.0.1:41998"], terminal({ env }))).toBe(2);
    expect(await runCli(["chats", "--data-dir", "d"], terminal({ env }))).toBe(2);
    expect(startStack).not.toHaveBeenCalled();
  });
});

describe("hostile ids", () => {
  const HOSTILE_IDS = ["x\x1b]0;pwned\x07", "a\u202eb", "a b", "a\nb", "..", ".", "", "x".repeat(129), "a/b", "a%2fb"];

  it.each(HOSTILE_IDS)("%j is refused before anything is asked, and nothing printed carries a control character", async (id) => {
    current = await startLiveChat();
    choose(id);

    const errors: string[] = [];

    expect(await runCli(["chats"], terminal({ cwd: current.proj, err: (t) => void errors.push(t), home: current.home, liveFolders: [current.data] }))).not.toBe(0);
    expect(errors.join("")).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202e]/);
    expect(seen()).toEqual([]);
    expect(issueLiveStoreGrant).not.toHaveBeenCalled();
  });

  it("the typed `margin chat --conv` with a hostile id prints it without control characters", async () => {
    current = await startLiveChat();

    const errors: string[] = [];

    await runCli(["chat", "--conv", "x\x1b]0;pwned\x07\u202e"], terminal({ cwd: current.proj, err: (t) => void errors.push(t), home: current.home, liveFolders: [current.data] }));
    expect(errors.join("")).toContain("no chat");
    expect(errors.join("")).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202e]/);
  });

  it.each(["0b9c7c1e-2f3a-4d8e-9a10-5c6d7e8f9a0b", "chat-lx3k9", "old-2-lx3k9", "c1", "task-42", "a.b_c-d"])("the usual id %s is accepted", async (id) => {
    const { chatIdRefusal } = await import("../../src/chats/reader.js");

    expect(chatIdRefusal(id)).toBeNull();
  });
});

describe("the hand-off", () => {
  it("a failure while reading the earlier messages (the body fails) is a warning, and the chat still opens", async () => {
    store = await askStore("/x", route("old", many(2)));
    putChat(store.tables, "old");
    choose("old");

    const errors: string[] = [];
    const broken = async (): Promise<Response> => ({ ok: true, status: 200, text: () => Promise.reject(new TypeError("body broke")) }) as Response;

    expect(await runCli(["chats", "--store", store.store.url], terminal({ err: (t) => void errors.push(t), fetchImpl: broken }))).toBe(0);
    expect(seen()).toHaveLength(1);
    expect(seen()[0]?.history).toEqual([]);
    expect(errors.join("")).toContain("could not read the earlier messages");
  });

  it("a stop signal raised during the hand-off means the chat is never opened", async () => {
    store = await askStore("/x", route("old", many(2)));
    putChat(store.tables, "old");

    const abort = new AbortController();

    vi.mocked(pickChat).mockImplementation(async () => {
      abort.abort();

      return { chosen: "old", exit: 0 };
    });
    expect(await runCli(["chats", "--store", store.store.url], terminal({ signal: abort.signal }))).toBe(0);
    expect(seen()).toEqual([]);
  });
});

describe("with the live shell sidecar (--tools shell)", () => {
  it("`margin chats` has no --tools flag: it is a usage error, so a picked chat never starts a shell", async () => {
    expect(await runCli(["chats", "--tools", "shell"], terminal())).toBe(2);
    expect(pickChat).not.toHaveBeenCalled();
  });

  it("a continued chat started with the shell still shows its earlier messages (the runChat inside the sidecar, and the plain one)", async () => {
    current = await startLiveChat();
    putChat(current.live.fake.tables, "old");

    const history = [{ role: "you", text: "earlier question" }] as const;
    const context = async () => [...history];
    const stack: Stack = { dataDir: "d", headlessShell: true, home: "h", pid: 1, port: 1, stop: async () => undefined, url: current.side.store.url };
    const base = { cwd: current.proj, home: current.home, liveFolders: [current.data], startStack: async () => stack };

    const shellFlags = new Flags(new Map<string, string | boolean>([["conv", "old"], ["tools", "shell"], ["shell-approval", "auto"], ["folder", current.proj]]));
    const errs: string[] = [];

    expect(await runChatCommand(shellFlags, terminal({ ...base, err: (t) => void errs.push(t) }), context), errs.join("")).toBe(0);
    expect(seen()).toHaveLength(1);
    expect(seen()[0]?.deps.shellSidecarUrl).toBe(current.side.store.url);
    expect(seen()[0]?.history).toEqual(history);
    expect(await runChatCommand(new Flags(new Map([["conv", "old"]])), terminal(base), context)).toBe(0);
    expect(seen()[1]?.deps.shellSidecarUrl).toBeUndefined();
    expect(seen()[1]?.history).toEqual(history);
  });
});
