// The chats reader: read-only by construction (GET only, a short list of routes, no token), every store string cleaned, loopback only.
import { describe, expect, it } from "vitest";
import { LiveRefusal, refuseNonLoopback } from "../../src/guard.js";
import { ChatsError, ChatsReader } from "../../src/chats/reader.js";
import { fakeChatsFetch, manyChats, msg } from "../helpers/chats-fake.js";

const URL_OK = "http://127.0.0.1:41999";
const words = (error: object | undefined): string => (error instanceof Error ? error.message : "");
const HOSTILE = "\x1b]52;c;aGVsbG8=\x07\x1b[2Jevil\r\u202eliar";

describe("ChatsReader reads", () => {
  it("lists a page with its next cursor, workspace names and the private mark", async () => {
    const fake = fakeChatsFetch({ chats: [{ id: "a", lastModified: 5, name: "alpha", workspaceId: "w1" }, { id: "b", lastModified: 4, name: "beta" }], prefs: JSON.stringify(["b"]), workspaces: [{ id: "w1", name: "Project One" }] });
    const reader = new ChatsReader(URL_OK, fake.fetch);
    const page = await reader.page({});

    expect(page.rows.map((r) => [r.id, r.name, r.workspace, r.priv])).toEqual([["a", "alpha", "Project One", false], ["b", "beta", "", true]]);
    expect(page.nextCursor).toBeNull();
  });

  it("pages with the cursor and filters with q (names and words)", async () => {
    const fake = fakeChatsFetch({ chats: manyChats(250) });
    const reader = new ChatsReader(URL_OK, fake.fetch);
    const first = await reader.page({ limit: 100 });
    const second = await reader.page({ cursor: first.nextCursor, limit: 100 });
    const hit = await reader.page({ query: "chat 17" });

    expect([first.rows.length, second.rows.length]).toEqual([100, 100]);
    expect(first.nextCursor).toBe("100");
    expect(hit.rows.map((r) => r.name)).toContain("chat 17");
  });

  it("reads a private list given as an array too, and treats a broken prefs as no private chats", async () => {
    const asArray = new ChatsReader(URL_OK, fakeChatsFetch({ chats: manyChats(2), prefs: ["c1"] }).fetch);
    const broken = new ChatsReader(URL_OK, fakeChatsFetch({ chats: manyChats(2), prefs: "fail" }).fetch);

    expect((await asArray.page({})).rows.map((r) => r.priv)).toEqual([true, false]);
    expect((await broken.page({})).rows.map((r) => r.priv)).toEqual([false, false]);
  });

  it("reads the latest messages: user and assistant text, a tool call as one line, no system and no tool result", async () => {
    const fake = fakeChatsFetch({
      chats: manyChats(1),
      messages: { c1: [msg("system", "be nice"), msg("user", "hi there"), msg("assistant", "", { toolCalls: JSON.stringify([{ function: { name: "read_file" } }]) }), msg("tool", "file text"), msg("assistant", "done\nall good")] },
    });
    const reader = new ChatsReader(URL_OK, fake.fetch);
    const [row] = (await reader.page({})).rows;

    if (!row) throw new Error("no row");

    const page = await reader.messages(row, { limit: 8 });

    expect(page.lines.map((l) => [l.role, l.text])).toEqual([["you", "hi there"], ["tool", "(tool: read_file)"], ["assistant", "done\nall good"]]);
    expect(page.lines[2]?.flat).toBe("done all good");
  });

  it("pages a transcript back with the cursor", async () => {
    const all = Array.from({ length: 7 }, (_, i) => msg("user", `m${i}`, { id: `x${i}` }));
    const reader = new ChatsReader(URL_OK, fakeChatsFetch({ chats: manyChats(1), messages: { c1: all } }).fetch);
    const [row] = (await reader.page({})).rows;

    if (!row) throw new Error("no row");

    const newest = await reader.messages(row, { limit: 3 });
    const older = await reader.messages(row, { cursor: newest.nextCursor, limit: 3 });

    expect(newest.lines.map((l) => l.text)).toEqual(["m4", "m5", "m6"]);
    expect(older.lines.map((l) => l.text)).toEqual(["m1", "m2", "m3"]);
  });
});

describe("ChatsReader is read-only", () => {
  it("sends GET only, only the allowed routes, no token header and no token route", async () => {
    const fake = fakeChatsFetch({ chats: manyChats(120), messages: { c1: [msg("user", "hello")] }, prefs: [], workspaces: [] });
    const reader = new ChatsReader(URL_OK, fake.fetch);
    const first = await reader.page({});
    const [row] = first.rows;

    if (!row) throw new Error("no row");

    await reader.page({ cursor: first.nextCursor });
    await reader.page({ query: "x" });
    await reader.messages(row, { limit: 8 });
    await reader.messages(row, { cursor: "1", limit: 50 });

    expect(fake.calls.length).toBeGreaterThan(5);
    expect(fake.calls.map((c) => c.method)).toEqual(fake.calls.map(() => "GET"));
    expect(fake.calls.every((c) => /^\/api\/(conversations|workspaces|prefs)(\/|\?|$)/.test(c.path))).toBe(true);
    expect(fake.calls.some((c) => c.path.includes("ui-token"))).toBe(false);
    expect(fake.calls.every((c) => c.headers["x-margin-ui"] === undefined)).toBe(true);
    // the store's own read channel covers the table list
    expect(fake.calls.filter((c) => c.path.startsWith("/api/conversations?")).every((c) => c.headers["x-margin-access"] === "read")).toBe(true);
  });
});

describe("ChatsReader cleans everything from the store", () => {
  it("names, workspace names, message text, tool names and error words come out inert", async () => {
    const fake = fakeChatsFetch({
      chats: [{ id: "h", lastModified: 1, name: HOSTILE, workspaceId: "w" }],
      messages: { h: [msg("user", HOSTILE), msg("assistant", "", { toolCalls: JSON.stringify([{ function: { name: HOSTILE } }]) })] },
      workspaces: [{ id: "w", name: HOSTILE }],
    });
    const reader = new ChatsReader(URL_OK, fake.fetch);
    const [row] = (await reader.page({})).rows;

    if (!row) throw new Error("no row");

    const page = await reader.messages(row, { limit: 8 });
    const all = [row.name, row.workspace, ...page.lines.flatMap((l) => [l.text, l.flat])].join("");

    expect(all).toContain("evil");
    expect(all).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202e]/);
    expect(all).not.toContain("]52");
  });

  it("an error from the store is cleaned too", async () => {
    const bad = new ChatsReader(URL_OK, (async () => new Response(JSON.stringify({ error: HOSTILE }), { status: 500 })) satisfies typeof fetch);
    const error = await bad.page({}).catch((e: Error) => e);

    expect(error).toBeInstanceOf(ChatsError);
    expect(words(error)).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202e]/);
  });

  it("an unreachable store is status 0 and says which store", async () => {
    const down = new ChatsReader(URL_OK, () => Promise.reject(new TypeError("fetch failed")));
    const error = await down.page({}).catch((e: Error) => e);

    expect(error).toBeInstanceOf(ChatsError);
    expect(error).toMatchObject({ status: 0 });
    expect(words(error)).toContain(URL_OK);
  });
});

describe("refuseNonLoopback", () => {
  it.each(["http://127.0.0.1:8124", "http://localhost:9", "http://[::1]:7"])("allows %s", (url) => {
    expect(() => refuseNonLoopback(url)).not.toThrow();
    expect(() => new ChatsReader(url, fakeChatsFetch({ chats: [] }).fetch)).not.toThrow();
  });

  it.each(["http://10.0.0.5:9000", "https://127.0.0.1:8124", "http://example.com", "http://127.0.0.1.evil.test", "http://user:pw@127.0.0.1:9", "not a url"])("refuses %s", (url) => {
    expect(() => refuseNonLoopback(url)).toThrow(LiveRefusal);
    expect(() => new ChatsReader(url, fakeChatsFetch({ chats: [] }).fetch)).toThrow(LiveRefusal);
  });
});
