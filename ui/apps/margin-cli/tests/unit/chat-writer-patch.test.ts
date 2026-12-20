// C-447 (S4): ChatWriter saves through the store's row patch, so a chat the app has open is never overwritten with a stale copy.
import { MessageRole, MessageType } from "@margin/agent-core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ChatWriter, SIDE_BRANCH_NOTICE } from "../../src/chat-writer.js";
import { asArray, isRecord, type JsonObject } from "../../src/json.js";
import { StoreClient } from "../../src/store-client.js";
import { fakeStore, type FakeStore } from "../helpers/fake-store.js";
import { Tables } from "../helpers/table-store.js";

let store: FakeStore;
let tables: Tables;
let notices: string[];

beforeEach(async () => {
  tables = new Tables();
  notices = [];
  tables.put("messages", { children: [], content: "", convId: "c1", id: "root", parent: null, role: "system", timestamp: 1, toolCalls: "", type: "root" });
  tables.put("conversations", { currNode: "root", id: "c1", lastModified: 1, name: "chat", workspaceId: "w1", cwd: "/work" });
  store = await fakeStore({ "GET /api/ui-token": { body: { token: "t" } } }, (seen) => tables.answer(seen) ?? { body: {} });
});

afterEach(() => store.close());

const writer = () => new ChatWriter(new StoreClient(store.url), "c1", (text) => notices.push(text));
const userSays = (content: string, timestamp = 10) => ({ content, role: MessageRole.USER, timestamp, type: MessageType.TEXT });
const calls = (suffix: string) => store.seen.filter((s) => s.path.endsWith(suffix));
const conv = (): JsonObject => tables.row("conversations", "c1") ?? {};
const children = (id: string): unknown => tables.row("messages", id)?.children;

describe("append", () => {
  it("adds the message, links it under its parent with a patch, then moves the chat with a patch that expects the old node", async () => {
    const written = await writer().append(userSays("hello", 42));

    expect(store.seen.filter((s) => s.method === "POST" && s.path.startsWith("/api/")).map((s) => s.path)).toEqual([
      "/api/conversations/get",
      "/api/messages/add",
      "/api/messages/patch",
      "/api/conversations/patch",
    ]);
    expect(calls("/api/messages/patch")[0]?.body).toEqual({ patches: [{ append: { children: [written.id] }, id: "root" }] });
    expect(calls("/api/conversations/patch")[0]?.body).toEqual({ patches: [{ expect: { currNode: "root" }, id: "c1", set: { currNode: written.id, lastModified: 42 } }] });
    expect(children("root")).toEqual([written.id]);
    expect(conv().currNode).toBe(written.id);
    expect(calls("/put")).toEqual([]);
    expect(notices).toEqual([]);
  });

  it("never sends a field the store keeps to its own rules in a patch", async () => {
    await writer().append(userSays("hello"));
    await writer().update("root", { ledger: "L" });

    for (const seen of calls("/patch")) {
      const patches = isRecord(seen.body) && Array.isArray(seen.body.patches) ? seen.body.patches.filter(isRecord) : [];

      for (const op of patches) {
        const named = [...Object.keys(isRecord(op.set) ? op.set : {}), ...(Array.isArray(op.unset) ? op.unset.map(String) : [])];

        expect(named.filter((field) => ["id", "convId", "workspaceId", "cwd"].includes(field))).toEqual([]);
      }
    }
    expect(conv().workspaceId).toBe("w1");
    expect(conv().cwd).toBe("/work");
  });

  it("when the parent was deleted in the app, removes the message it just added and says so", async () => {
    tables.table("messages").delete("root");

    await expect(writer().append(userSays("hello"))).rejects.toThrow(/the message this reply continues was deleted in the app/);

    expect([...tables.table("messages").keys()]).toEqual([]);
    expect(conv().currNode).toBe("root");
  });

  it("when the chat itself was deleted, removes the message and the parent link is not left dangling", async () => {
    tables.beforePatch = (table) => {
      if (table === "conversations") tables.table("conversations").delete("c1");
    };

    await expect(writer().append(userSays("hello"))).rejects.toThrow(/this chat was deleted in the app/);

    expect([...tables.table("messages").keys()]).toEqual(["root"]);
    expect(children("root")).toEqual([]);
  });

  it("when the app moved the chat on, keeps the reply as a side branch, leaves currNode alone and tells the person", async () => {
    tables.put("messages", { children: [], content: "app", convId: "c1", id: "app-node", parent: "root", role: "user", timestamp: 5, toolCalls: "", type: "text" });
    tables.beforePatch = (table) => {
      if (table === "conversations") conv().currNode = "app-node";
    };

    const written = await writer().append(userSays("from the CLI"));

    expect(conv().currNode).toBe("app-node");
    expect(tables.row("messages", written.id)?.parent).toBe("root");
    expect(children("root")).toEqual([written.id]);
    expect(notices).toEqual(["the app moved this chat on; your reply was kept as a side branch"]);
  });

  it("after a side branch, the next messages of the same run hang under it and still do not move currNode", async () => {
    tables.put("messages", { children: [], content: "app", convId: "c1", id: "app-node", parent: "root", role: "user", timestamp: 5, toolCalls: "", type: "text" });
    tables.beforePatch = (table, ops) => {
      if (table === "conversations" && ops.length === 1 && conv().currNode === "root") conv().currNode = "app-node";
    };

    const w = writer();
    const first = await w.append(userSays("one"));
    const second = await w.append({ content: "two", role: MessageRole.ASSISTANT, timestamp: 11, type: MessageType.TEXT });

    expect(tables.row("messages", second.id)?.parent).toBe(first.id);
    expect(children(first.id)).toEqual([second.id]);
    expect(conv().currNode).toBe("app-node");
    expect(notices).toHaveLength(1);
    expect((await w.branch()).map((m) => m.id)).toEqual([first.id, second.id]);
  });
});

/** the app answers in the chat while the model is still working: its own message under `parent`, and the chat moved to it */
function appSpeaksUnder(parent: string): void {
  tables.put("messages", { children: [], content: "app", convId: "c1", id: "appmsg", parent, role: "user", timestamp: 5, toolCalls: "", type: "text" });
  const row = tables.row("messages", parent);

  if (row) row.children = [...asArray(row.children).map(String), "appmsg"];
  conv().currNode = "appmsg";
}

describe("the writer keeps its own place in the chat", () => {
  it("a reply written after the app moved on does not hang under the app's message, does not move the chat, and says so once", async () => {
    const w = writer();
    const question = await w.append(userSays("cli question"));

    appSpeaksUnder(question.id);

    const reply = await w.append({ content: "cli reply", role: MessageRole.ASSISTANT, timestamp: 11, type: MessageType.TEXT });

    expect(tables.row("messages", reply.id)?.parent).toBe(question.id);
    expect(children(question.id)).toEqual(["appmsg", reply.id]);
    expect(conv().currNode).toBe("appmsg");
    expect(notices).toEqual([SIDE_BRANCH_NOTICE]);
  });

  it("tool results after a side branch hang under the side branch, and later appends do not repeat the notice", async () => {
    const w = writer();
    const question = await w.append(userSays("q"));

    appSpeaksUnder(question.id);

    const step = await w.append({ content: "calls", role: MessageRole.ASSISTANT, timestamp: 11, type: MessageType.TEXT });
    const tool = await w.append({ content: "result", role: MessageRole.TOOL, timestamp: 12, toolCallId: "t1", type: MessageType.TEXT });
    const answer = await w.append({ content: "done", role: MessageRole.ASSISTANT, timestamp: 13, type: MessageType.TEXT });

    expect([step, tool, answer].map((m) => tables.row("messages", m.id)?.parent)).toEqual([question.id, step.id, tool.id]);
    expect(conv().currNode).toBe("appmsg");
    expect(notices).toHaveLength(1);
    expect((await w.branch()).map((m) => m.id)).toEqual([question.id, step.id, tool.id, answer.id]);
  });

  it("without the app moving, every message hangs under the one before and the chat follows", async () => {
    const w = writer();
    const a = await w.append(userSays("a"));
    const b = await w.append({ content: "b", role: MessageRole.ASSISTANT, timestamp: 11, type: MessageType.TEXT });

    expect(tables.row("messages", b.id)?.parent).toBe(a.id);
    expect(conv().currNode).toBe(b.id);
    expect(notices).toEqual([]);
  });

  it("a historical timestamp never moves the chat's lastModified back", async () => {
    conv().lastModified = 5000;

    const w = writer();

    await w.append(userSays("old", 100));
    expect(conv().lastModified).toBe(5000);
    await w.append(userSays("new", 9000));
    expect(conv().lastModified).toBe(9000);
    await w.append(userSays("older again", 200));
    expect(conv().lastModified).toBe(9000);
  });
});

describe("a failure between the writes leaves no orphan", () => {
  it("a 500 on the parent patch takes the added message back out and rethrows", async () => {
    tables.fail = (table, action) => (table === "messages" && action === "patch" ? { body: { error: "boom" }, status: 500 } : null);

    await expect(writer().append(userSays("hello"))).rejects.toThrow(/boom/);

    tables.fail = null;
    expect([...tables.table("messages").keys()]).toEqual(["root"]);
    expect(children("root")).toEqual([]);
  });

  it("a 500 on the chat patch removes the message and its link from the parent", async () => {
    tables.fail = (table, action) => (table === "conversations" && action === "patch" ? { body: { error: "boom" }, status: 500 } : null);

    await expect(writer().append(userSays("hello"))).rejects.toThrow(/boom/);

    tables.fail = null;
    expect([...tables.table("messages").keys()]).toEqual(["root"]);
    expect(children("root")).toEqual([]);
    expect(conv().currNode).toBe("root");
  });
});

describe("a failure after the chat moved", () => {
  const status500 = { body: { error: "boom" }, status: 500 };

  it("a 500 AFTER the move committed leaves the message, which the chat now points at", async () => {
    tables.failAfter = (table, action) => (table === "conversations" && action === "patch" ? status500 : null);

    const written = await writer().append(userSays("hello"));

    tables.failAfter = null;
    expect(conv().currNode).toBe(written.id);
    expect(tables.row("messages", written.id)).toBeDefined();
    expect(children("root")).toEqual([written.id]);
  });

  it("a 500 BEFORE the move (nothing applied) takes the message back out", async () => {
    tables.fail = (table, action) => (table === "conversations" && action === "patch" ? status500 : null);

    await expect(writer().append(userSays("hello"))).rejects.toThrow(/boom/);

    tables.fail = null;
    expect([...tables.table("messages").keys()]).toEqual(["root"]);
    expect(conv().currNode).toBe("root");
  });

  it("when the chat cannot be read again to find out, the message stays", async () => {
    let reads = 0;

    tables.fail = (table, action) => (table === "conversations" && action === "patch" ? status500 : table === "conversations" && action === "get" && ++reads > 1 ? status500 : null);

    await expect(writer().append(userSays("hello"))).rejects.toThrow(/boom/);

    tables.fail = null;
    expect(tables.row("messages", "root")?.children).toHaveLength(1);
    expect([...tables.table("messages").keys()]).toHaveLength(2);
  });
});

describe("what was deleted", () => {
  it("the chat: 'this chat was deleted in the app'", async () => {
    const w = writer();

    // the chat is read first (it is there), then deleted before the move
    tables.beforePatch = (table) => {
      if (table === "conversations") tables.table("conversations").delete("c1");
    };

    await expect(w.append(userSays("hello"))).rejects.toThrow(/^this chat was deleted in the app$/);
  });

  it("only the message the reply continues: it says so and not that the chat is gone", async () => {
    const w = writer();
    const first = await w.append(userSays("one"));

    tables.table("messages").delete(first.id);

    await expect(w.append(userSays("two"))).rejects.toThrow(/^the message this reply continues was deleted in the app$/);
    expect(conv().name).toBe("chat");
  });
});

describe("update", () => {
  it("is one patch that sets the fields, with no read", async () => {
    await writer().update("root", { ledger: "L", manifest: "M" });

    expect(store.seen.map((s) => s.path)).toEqual(["/api/messages/patch"]);
    expect(calls("/patch")[0]?.body).toEqual({ patches: [{ id: "root", set: { ledger: "L", manifest: "M" } }] });
    expect(tables.row("messages", "root")?.ledger).toBe("L");
  });

  it("says a message that is not there is missing", async () => {
    await expect(writer().update("nope", { ledger: "L" })).rejects.toThrow(/message nope is missing/);
  });

  it("refuses a field a patch may not carry", async () => {
    await expect(writer().update("root", { convId: "other" })).rejects.toThrow(/convId/);
    expect(calls("/patch")).toEqual([]);
  });
});

describe("a store without the patch action", () => {
  beforeEach(() => {
    tables.old = true;
  });

  it("appends the way it did before (get, merge, put) and asks for patch only once", async () => {
    const w = writer();
    const a = await w.append(userSays("one"));
    const b = await w.append({ content: "two", role: MessageRole.ASSISTANT, timestamp: 11, type: MessageType.TEXT });

    expect(calls("/patch")).toHaveLength(1);
    expect(children("root")).toEqual([a.id]);
    expect(children(a.id)).toEqual([b.id]);
    expect(conv().currNode).toBe(b.id);
    expect(conv().workspaceId).toBe("w1");
  });

  it("update works through the fallback", async () => {
    await writer().update("root", { ledger: "L" });

    expect(tables.row("messages", "root")?.ledger).toBe("L");
  });

  it("a parent that is missing is still reported (as the deleted message it is)", async () => {
    tables.table("messages").delete("root");

    await expect(writer().append(userSays("hello"))).rejects.toThrow(/the message this reply continues was deleted in the app/);
    expect([...tables.table("messages").keys()]).toEqual([]);
  });

  it("when the app moved the chat on, the fallback keeps a side branch too", async () => {
    tables.put("messages", { children: [], content: "app", convId: "c1", id: "app-node", parent: "root", role: "user", timestamp: 5, toolCalls: "", type: "text" });
    conv().currNode = "app-node";

    const w = writer();
    // the writer reads the chat at its own pace: move the app on again between that read and the write
    const original = w.conversation.bind(w);
    let first = true;

    w.conversation = async () => {
      const read = await original();

      if (first) {
        first = false;
        conv().currNode = "newer";
      }

      return read;
    };

    const written = await w.append(userSays("late"));

    expect(conv().currNode).toBe("newer");
    expect(tables.row("messages", written.id)?.parent).toBe("app-node");
    expect(notices).toHaveLength(1);
  });
});

describe("the store is down", () => {
  it("throws the store's own error and writes nothing", async () => {
    const down = new ChatWriter(new StoreClient("http://127.0.0.1:9"), "c1");

    await expect(down.append(userSays("hello"))).rejects.toThrow(/did not answer/);
  });
});
