// C-467 S2b: `margin chat` attaches to the owner's live store (an in-process fake answers http://127.0.0.1:8124; no real port is ever contacted).
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startLiveChat, TOKEN, type LiveChat } from "../helpers/live-chat.js";
import type { Seen } from "../helpers/fake-store.js";

let current: LiveChat | undefined;

afterEach(async () => {
  await current?.close();
  current = undefined;
});

async function start(options: Parameters<typeof startLiveChat>[0] = {}): Promise<LiveChat> {
  current = await startLiveChat(options);

  return current;
}

/** The chats the fake store holds, with an existing chat `old` (root, one user and one assistant message). */
function seedOld(c: LiveChat, name = "old"): void {
  const { tables } = c.live.fake;

  tables.put("conversations", { currNode: "m2", cwd: c.chatFolder, id: name, lastModified: 5, name: "an old chat", workspaceId: "w1" });
  tables.put("messages", { children: ["m1"], content: "", convId: name, id: "root", parent: null, role: "system", timestamp: 1, toolCalls: "", type: "root" });
  tables.put("messages", { children: ["m2"], content: "earlier question", convId: name, id: "m1", parent: "root", role: "user", timestamp: 2, toolCalls: "", type: "text" });
  tables.put("messages", { children: [], content: "earlier answer", convId: name, id: "m2", parent: "m1", role: "assistant", timestamp: 3, toolCalls: "", type: "text" });
}

const paths = (c: LiveChat): string[] => c.live.seen().map((s) => `${s.method} ${s.path.split("?")[0]}`);
const hasToken = (seen: Seen): boolean => seen.headers["x-margin-ui"] !== undefined;

describe("starting: the token file", () => {
  it("a missing ui-token file exits 4 with the words, and nothing is sent", async () => {
    const c = await start({ token: null });

    expect(await c.chat([], ["hi"])).toBe(4);
    expect(c.err.join("")).toContain(`start Margin first (no readable ui-token in ${c.data})`);
    expect(c.live.attempts).toEqual([]);
  });

  it("a token file others can read exits 4 the same way and nothing is sent", async () => {
    const c = await start({ mode: 0o644 });

    expect(await c.chat([], ["hi"])).toBe(4);
    expect(c.err.join("")).toContain("start Margin first");
    expect(c.live.attempts).toEqual([]);
  });

  it("a stale token (the store answers 403 to it) exits 4 and says to restart Margin", async () => {
    const c = await start({ overrides: { "GET /api/shell/mode": { body: { error: "forbidden" }, status: 403 } } });

    expect(await c.chat([], ["hi"])).toBe(4);
    expect(c.err.join("")).toMatch(/token file is stale: restart Margin/);
    expect(c.err.join("")).not.toContain(TOKEN);
  });
});

describe("a turn in the live store", () => {
  it("sends the token only to the routes that need it, never asks the store for one, and never touches the page's folder", async () => {
    const c = await start();

    expect(await c.chat([], ["hello"])).toBe(0);

    const seen = c.live.seen();
    const allowed = new Set(["/api/pins/observe", "/api/outputs/read", "/api/workspaces/create", "/api/shell/mode"]);

    // the instrument can report a positive: the pin observer is sent the token
    expect(seen.some((s) => s.path === "/api/pins/observe" && hasToken(s))).toBe(true);
    expect(seen.some((s) => s.path === "/api/shell/mode" && hasToken(s))).toBe(true);

    for (const entry of seen.filter(hasToken)) expect(allowed.has(entry.path.split("?")[0] ?? ""), `${entry.method} ${entry.path} carried the token`).toBe(true);

    expect(paths(c)).not.toContain("GET /api/ui-token");
    expect(seen.filter((s) => s.path.startsWith("/api/workspace") && !s.path.startsWith("/api/workspaces"))).toEqual([]);
    // the only shell route is the one read that proves the token belongs to this store
    expect(paths(c).filter((p) => p.includes("/api/shell/"))).toEqual(paths(c).filter((p) => p === "GET /api/shell/mode"));
    expect(c.live.attempts.every((a) => a.port === "8124")).toBe(true);
  });

  it("the token is in no event, no error, no trace", async () => {
    const c = await start();

    await c.chat([], ["hello"]);

    expect(c.out.join("") + c.err.join("")).not.toContain(TOKEN);
    // and in nothing sent to the store either (it is a header, never a body or a path)
    expect(JSON.stringify(c.live.seen().map((s) => [s.path, s.body]))).not.toContain(TOKEN);

    const traces = join(c.data, "traces");
    const files = existsSync(traces) ? readdirSync(traces, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()) : [];

    for (const file of files) expect(readFileSync(join(file.parentPath, file.name), "utf8")).not.toContain(TOKEN);
  });

  it("never deletes a chat or a message and never runs the consolidation job", async () => {
    const c = await start();

    await c.chat([], ["hello"]);

    expect(paths(c).filter((p) => /\/delete$|\/api\/schedule\/run|\/api\/memory\/learned/.test(p))).toEqual([]);
  });

  it("a chat made here is made as the app makes one: one root, the working-directory note, then the turn", async () => {
    const c = await start();

    await c.chat([], ["hello"]);

    const rows = [...c.live.fake.tables.table("messages").values()];

    expect(rows.filter((r) => r.type === "root")).toHaveLength(1);
    expect(rows.filter((r) => r.isSynthetic === true)).toHaveLength(1);
  });
});

describe("--conv attaches to an existing chat", () => {
  it("adds only the new turn: no second root, system message or working-directory note, and the chat's own folder is kept", async () => {
    const c = await start();

    seedOld(c);

    const before = c.live.fake.tables.table("messages").size;

    expect(await c.chat(["--conv", "old"], ["a new question"])).toBe(0);

    const rows = [...c.live.fake.tables.table("messages").values()];

    expect(c.live.fake.tables.table("messages").size).toBe(before + 2);
    expect(rows.filter((r) => r.type === "root")).toHaveLength(1);
    expect(rows.filter((r) => r.isSynthetic === true)).toEqual([]);
    expect(rows.filter((r) => r.role === "system" && r.type !== "root")).toEqual([]);
    expect(c.live.fake.tables.table("conversations").size).toBe(1);
    expect(c.live.fake.tables.row("conversations", "old")?.cwd).toBe(c.chatFolder);
  });

  it("an id that is not in Margin is refused: no chat is made under a typo", async () => {
    const c = await start();

    expect(await c.chat(["--conv", "nope"], ["hi"])).toBe(4);
    expect(c.err.join("")).toContain("no chat nope in Margin; use /new");
    expect(c.live.fake.tables.table("messages").size).toBe(0);
    expect(paths(c).filter((p) => p.endsWith("/put") || p.endsWith("/add"))).toEqual([]);
  });
});

describe("--workspace in the live store", () => {
  it("creates the project when the name is new, with the token, once", async () => {
    const c = await start({ overrides: { "GET /api/workspaces": { body: { workspaces: [] } }, "POST /api/workspaces/create": { body: { id: "w9" } } } });

    expect(await c.chat(["--workspace", "Plans"], ["hi"])).toBe(0);

    const creates = c.live.seen().filter((s) => s.path === "/api/workspaces/create");

    expect(creates).toHaveLength(1);
    expect(hasToken(creates[0] as Seen)).toBe(true);
    expect(creates[0]?.body).toEqual({ name: "Plans" });
  });

  it("attaches to a project that exists, with no create call", async () => {
    const c = await start({ overrides: { "GET /api/workspaces": { body: { workspaces: [{ id: "w2", name: "Plans" }] } } } });

    expect(await c.chat(["--workspace", "Plans"], ["hi"])).toBe(0);
    expect(paths(c)).not.toContain("POST /api/workspaces/create");
    expect(c.live.fake.tables.row("conversations", [...c.live.fake.tables.table("conversations").keys()][0] ?? "")?.workspaceId).toBe("w2");
  });
});

describe("the shell stays out of the live store until S3", () => {
  it("--tools shell exits 4 and sends nothing", async () => {
    const c = await start();

    expect(await c.chat(["--tools", "shell", "--folder", c.proj], ["hi"])).toBe(4);
    expect(c.err.join("")).toMatch(/shell/);
    expect(c.live.attempts).toEqual([]);
  });
});

describe("working folders", () => {
  it("the folder margin was started in is still the second working folder of an existing chat; --no-cwd takes it away", async () => {
    const c = await start();

    seedOld(c);
    c.model.script([{ toolCalls: [{ arguments: { content: "in", path: join(c.proj, "from-start.txt") }, name: "write_file" }] }, { text: "ok" }]);
    await c.chat(["--conv", "old", "--tools", "files-write"], ["q"]);
    expect(existsSync(join(c.proj, "from-start.txt"))).toBe(true);

    c.model.script([{ toolCalls: [{ arguments: { content: "in", path: join(c.proj, "second.txt") }, name: "write_file" }] }, { text: "ok" }]);
    await c.chat(["--conv", "old", "--tools", "files-write", "--no-cwd"], ["q"]);
    expect(existsSync(join(c.proj, "second.txt"))).toBe(false);
  });

  it("starting from a folder inside the data folder is refused (the turn ends with exit 4), not opened, even when it is not on the list of live folders", async () => {
    const c = await start();
    const inside = join(c.data, "elsewhere");

    mkdirSync(inside, { recursive: true });
    seedOld(c);

    await c.chat(["--conv", "old"], ["q"], { cwd: inside, liveFolders: [] });
    expect(c.err.join("")).toMatch(/refused: the current folder .* data folder/);
    expect(c.err.join("")).toContain("turn ended with exit 4");
    expect(c.live.fake.tables.table("messages").size).toBe(3);
  });

  it("the chat's own folder inside the live data folder is open to the file tools, the rest of the data folder is not", async () => {
    const own = (c: LiveChat, file: string): string => join(c.chatFolder, file);
    const c = await start();

    c.model.script([
      { toolCalls: [{ arguments: { path: own(c, "note.txt") }, name: "read_file" }] },
      { toolCalls: [{ arguments: { path: join(c.data, "chats.db") }, name: "read_file" }] },
      { toolCalls: [{ arguments: { content: "hi", path: own(c, "made.txt") }, name: "write_file" }] },
      { toolCalls: [{ arguments: { content: "no", path: join(c.data, "prefs.json") }, name: "write_file" }] },
      { text: "done" },
    ]);

    expect(await c.chat(["--tools", "files-write"], ["work in your folder"])).toBe(0);

    const read = c.model.toolRuns.map((r) => (typeof r.params === "object" && r.params !== null && !Array.isArray(r.params) ? r.params.path : null));

    expect(read).toContain(own(c, "note.txt"));
    expect(read).not.toContain(join(c.data, "chats.db"));
    expect(existsSync(own(c, "made.txt"))).toBe(true);
    expect(existsSync(join(c.data, "prefs.json"))).toBe(false);
  });
});

describe("a private chat", () => {
  it("a turn adds nothing to the notebook when the store lists the chat as private; a public chat is synced", async () => {
    const privateList = (conv: string) => ({ "GET /api/prefs": { body: { items: { "Margin.notebookPrivateChats": JSON.stringify([conv]) } } } });
    const c = await start({ overrides: privateList("old") });

    seedOld(c);
    await c.chat(["--conv", "old"], ["secret"]);
    expect(paths(c).filter((p) => p.includes("/api/notebook/"))).toEqual([]);
    await c.close();

    const d = await start();

    seedOld(d);
    await d.chat(["--conv", "old"], ["open"]);
    expect(paths(d)).toContain("POST /api/notebook/sync");
  });

  it("when the private list cannot be read, the chat is treated as private", async () => {
    const c = await start({ overrides: { "GET /api/prefs": { body: { error: "no" }, status: 500 } } });

    seedOld(c);
    await c.chat(["--conv", "old"], ["q"]);
    expect(paths(c).filter((p) => p.includes("/api/notebook/"))).toEqual([]);
  });
});

describe("the app and the CLI at the same time", () => {
  it("when the app moves the chat on during the reply, the plain loop shows the side-branch notice", async () => {
    const c = await start();

    seedOld(c);
    c.live.fake.tables.beforePatch = (table, ops) => {
      const row = c.live.fake.tables.row("conversations", "old");

      if (table === "conversations" && row && ops.length === 1) row.currNode = "app-node";
    };

    expect(await c.chat(["--conv", "old"], ["q"])).toBe(0);
    expect(c.err.join("") + c.out.join("")).toContain("the app moved this chat on; your reply was kept as a side branch");
  });
});
