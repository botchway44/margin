import { afterEach, describe, expect, it } from "vitest";
import { CLI_ORIGIN, StoreClient, StoreError } from "../../src/store-client.js";
import { toBlockPins, toCoreMessage } from "../../src/store-docs.js";
import { fakeStore, type FakeStore } from "../helpers/fake-store.js";

let store: FakeStore | undefined;

afterEach(async () => {
  await store?.close();
  store = undefined;
});

const message = { children: ["b"], content: "hello", convId: "c", id: "a", parent: null, role: "user", timestamp: 5, toolCalls: "", type: "text" };

describe("the store client narrows what the store says", () => {
  it("turns rows into core messages and drops a row that is not one", async () => {
    store = await fakeStore({ "POST /api/messages/query": { body: [message, { id: "x" }, { ...message, id: "z", role: "robot" }, "text"] } });

    const rows = await new StoreClient(store.url).messagesOf(["c"]);

    expect(rows.map((m) => m.id)).toEqual(["a"]);
    expect(store.seen[0]?.body).toEqual({ field: "convId", op: "in", value: ["c"] });
  });

  it("sends the read-channel mark on reads the tools make, and not on the others", async () => {
    store = await fakeStore({ "GET /api/notebook": { body: { index: "x" } }, "POST /api/conversations/get": { body: [null] } });

    const client = new StoreClient(store.url);

    await client.notebook("conv=c&what=index");
    await client.conversation("c");

    expect(store.seen.map((s) => s.headers["x-margin-access"])).toEqual(["read", undefined]);
  });

  it("throws the store's own words for a refusal, and says so when it cannot be reached", async () => {
    store = await fakeStore({ "POST /api/summarize": { body: { error: "no summary model" }, status: 503 } });

    await expect(new StoreClient(store.url).summarize([], "p")).rejects.toMatchObject({ message: "no summary model", status: 503 });

    const gone = new StoreClient("http://127.0.0.1:9");

    await expect(gone.health()).rejects.toBeInstanceOf(StoreError);
    await expect(gone.health()).rejects.toThrow(/did not answer/);
  });

  it("reports the summary's model only when the store named one", async () => {
    store = await fakeStore({ "POST /api/summarize": { body: { model: "writer-1", summary: "s" } } });

    await expect(new StoreClient(store.url).summarize([], "p")).resolves.toEqual({ model: "writer-1", summary: "s" });

    await store.close();
    store = await fakeStore({ "POST /api/summarize": { body: { summary: "s" } } });

    await expect(new StoreClient(store.url).summarize([], "p")).resolves.toEqual({ summary: "s" });
  });

  it("rejects an empty summary", async () => {
    store = await fakeStore({ "POST /api/summarize": { body: { model: "m", summary: "  " } } });

    await expect(new StoreClient(store.url).summarize([], "p")).rejects.toThrow(/returned nothing/);
  });

  it("asks for the page token the way the app's page does, once, and sends it on the pin rules", async () => {
    store = await fakeStore({ "GET /api/ui-token": { body: { token: "TOK" } }, "POST /api/pins/observe": { body: { made: [{}, {}], moved: 1, skipped: null } } });

    const client = new StoreClient(store.url);
    const first = await client.observePins("c", [{ content: "x", id: "1", role: "user", timestamp: 1 }]);

    await client.observePins("c", []);

    expect(first).toEqual({ added: 2, moved: 1, skipped: null });
    expect(store.seen.filter((s) => s.path === "/api/ui-token")).toHaveLength(1);
    expect(store.seen[0]?.headers).toMatchObject({ origin: CLI_ORIGIN, "sec-fetch-site": "same-origin" });
    expect(store.seen.filter((s) => s.path === "/api/pins/observe").every((s) => s.headers["x-margin-ui"] === "TOK")).toBe(true);
  });

  it("explains a store that would not give the token", async () => {
    store = await fakeStore({ "GET /api/ui-token": { body: { error: "no" }, status: 403 } });

    await expect(new StoreClient(store.url).observePins("c", [])).rejects.toThrow(/margin-cli stack/);
  });

  it("reads the memory notes field by field", async () => {
    store = await fakeStore({ "GET /api/memory": { body: { allowed: ["/a", 3], dataDir: "/d", text: "T", project: true } } });

    expect(await new StoreClient(store.url).memory("c", 8000)).toMatchObject({ allowed: ["/a"], aliases: [], dataDir: "/d", episodesDir: null, folderText: "", project: true, text: "T" });
    expect(store.seen[0]?.path).toBe("/api/memory?conv=c&window=8000");
  });

  it("sends the folder margin was started in as start=, and nothing when there is none (the app sends none)", async () => {
    store = await fakeStore({ "GET /api/memory": { body: { text: "T" } } });

    await new StoreClient(store.url).memory("c", 8000, "/work/harbor tracker");
    await new StoreClient(store.url).memory("c", 8000);

    expect(store.seen[0]?.path).toBe("/api/memory?conv=c&window=8000&start=%2Fwork%2Fharbor%20tracker");
    expect(store.seen[1]?.path).toBe("/api/memory?conv=c&window=8000");
  });

  it("finds the chats of the asking chat's workspace, loose chats included", async () => {
    const row = (id: string, workspaceId?: string) => ({ currNode: "n", id, lastModified: 1, name: id, ...(workspaceId ? { workspaceId } : {}) });

    store = await fakeStore({ "GET /api/conversations": { body: [row("a", "w1"), row("b", "w1"), row("c", "w2"), row("d"), row("e")] } });

    const client = new StoreClient(store.url);

    expect((await client.workspaceChats("a")).map((c) => c.id)).toEqual(["a", "b"]);
    expect((await client.workspaceChats("d")).map((c) => c.id)).toEqual(["d", "e"]);
    expect(await client.workspaceChats("zzz")).toEqual([]);
  });

  it("the folder guard answers null when the store cannot be asked and the verdict otherwise", async () => {
    store = await fakeStore({ "POST /api/folderguard/check": { body: { blocked: ["/x"], reason: "r", verdict: "blocked" } } });

    expect(await new StoreClient(store.url).folderGuard("c", "read_file", {}, "/f", "id")).toEqual({ blocked: ["/x"], folder: "", paths: [], reason: "r", verdict: "blocked" });

    const down = await fakeStore({ "POST /api/folderguard/check": { body: { error: "x" }, status: 500 } });

    expect(await new StoreClient(down.url).folderGuard("c", "read_file", {}, "/f", "id")).toBeNull();
    await down.close();
  });

  it("reads the summary writer's limit, and no limit when the store says nothing", async () => {
    store = await fakeStore({ "GET /api/summarizer": { body: { provider: "p", providers: [{ id: "p", inputTokens: 6000 }] } } });

    expect(await new StoreClient(store.url).summaryInputLimit()).toBe(6000);

    const none = await fakeStore({});

    expect(await new StoreClient(none.url).summaryInputLimit()).toBe(Infinity);
    await none.close();
  });
});

describe("store-docs", () => {
  it("toCoreMessage keeps the optional fields it knows", () => {
    expect(toCoreMessage({ ...message, kept: 3, ledger: "L", manifest: "M", toolCallId: "t", isSynthetic: true })).toMatchObject({ isSynthetic: true, kept: 3, ledger: "L", manifest: "M", toolCallId: "t" });
    expect(toCoreMessage({ ...message, timestamp: "5" })).toBeNull();
  });

  it("toBlockPins keeps well-formed pins only", () => {
    expect(toBlockPins({ pins: [{ from: "you", id: "1", kind: "hand", text: "t", tool: null }, { from: "nobody", id: "2", kind: "hand", text: "t" }, 5] })).toEqual([{ from: "you", id: "1", kind: "hand", text: "t", tool: null }]);
  });
});
