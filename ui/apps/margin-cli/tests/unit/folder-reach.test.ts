// C-503 S3: the file tools reach every folder the chat has (the start folder, the project's `always` folders), and ask the person about an `ask` folder.
import type { ToolCall, ToolDefinition } from "@ggml-org/llama-harness";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ApprovalGate, folderPromptText, type ApprovalRequest, type Responder } from "../../src/approval.js";
import { collector, type ApprovalRequestEvent } from "../../src/events.js";
import { folderReach, runFolders } from "../../src/folder-reach.js";
import { isInsideFolder } from "../../src/guard.js";
import type { JsonObject } from "../../src/json.js";
import { type ChatFolderEntry, type GuardVerdict, StoreClient } from "../../src/store-client.js";
import { createRunTools, type AskFolder, type ToolEnv } from "../../src/tools/index.js";

const dir = (name: string): string => realpathSync(mkdtempSync(join(tmpdir(), `margin-c503-${name}-`)));
const entry = (path: string, access: "always" | "ask", working = false): ChatFolderEntry => ({ access, attached: !working, label: path.split("/").pop() ?? path, path, working });

/** The store's folder guard, as it answers for a project chat: `ask` for a path in an ask-first folder, `allow` otherwise. */
class GuardStore extends StoreClient {
  constructor(private readonly askRoots: string[]) {
    super("http://127.0.0.1:9");
  }

  override async folderGuard(_conv: string, _tool: string, args: JsonObject, folder: string | null): Promise<GuardVerdict | null> {
    const path = typeof args.path === "string" ? args.path : "";
    const ask = this.askRoots.some((root) => isInsideFolder(path, root));

    return { blocked: [], folder: folder ?? "", paths: [], reason: "", verdict: ask ? "ask" : "allow" };
  }
}

const def = (name: string): ToolDefinition => ({ function: { description: name, name, parameters: { properties: {}, required: [], type: "object" } }, type: "function" });
const call = (name: string, args: JsonObject, id = "c1"): ToolCall => ({ function: { arguments: JSON.stringify(args), name }, id, type: "function" });
const ctx = { pauseTimeout: () => () => undefined, update: () => undefined };

function setup(input: { askRoots: AskFolder[]; open: string[]; chat: string; person: ((tool: string, target: string, folder: AskFolder) => Promise<boolean>) | null }) {
  const asked: Array<{ tool: string; target: string; folder: string }> = [];
  const env: ToolEnv = {
    askFolders: input.askRoots,
    askPerson: input.person === null ? null : async (tool, target, folder) => {
      asked.push({ folder: folder.path, target, tool });

      return input.person?.(tool, target, folder) ?? false;
    },
    clock: () => new Date(0),
    conversationId: "c503",
    extraRoots: input.open,
    folder: input.chat,
    home: null,
    live: [],
    modelUrl: "http://127.0.0.1:9",
    notes: { aliases: [], allowed: [], dataDir: null, episodesDir: null, folderList: [], folderText: "", project: false, text: "" },
    store: new GuardStore(input.askRoots.map((f) => f.path)),
    write: true,
  };
  const tools = createRunTools([def("write_file"), def("edit_file"), def("read_file")], env);
  const use = (name: string, args: JsonObject, id?: string) => (tools.find((t) => t.definition.function.name === name) ?? tools[0]).execute(call(name, args, id), ctx);

  return { asked, use };
}

describe("folderReach and runFolders", () => {
  it("opens the start folder and every always folder; asks about ask folders; names each in run_start", () => {
    const [start, tide, old] = ["/w/harbor", "/w/tide", "/w/old"];
    const entries = [entry(start, "always", true), entry(tide, "always"), entry(old, "ask")];
    const reach = folderReach(entries, start);

    expect(reach.open).toEqual([start, tide]);
    expect(reach.ask).toEqual([{ label: "old", path: old }]);
    expect(runFolders({ chat: "/data/ws/chat", current: start, currentSource: "cwd", entries })).toEqual([
      { access: "open", label: "chat folder", path: "/data/ws/chat", source: "chat-folder" },
      { access: "open", label: "harbor", path: start, source: "cwd" },
      { access: "open", label: "tide", path: tide, source: "project" },
      { access: "ask", label: "old", path: old, source: "project" },
    ]);
  });

  it("an ask folder that is the start folder is open (the person ran margin in it); with --no-cwd nothing is added", () => {
    expect(folderReach([entry("/w/x", "ask", true)], "/w/x")).toMatchObject({ ask: [], open: ["/w/x"] });
    expect(folderReach([], null)).toMatchObject({ ask: [], open: [] });
  });
});

describe("the file tools in a project's attached folders", () => {
  it("writes and edits in an always folder with no question (the mismatch with the shell is gone)", async () => {
    const chat = dir("chat");
    const tide = dir("tide");
    const { asked, use } = setup({ askRoots: [], chat, open: [tide], person: null });

    expect((await use("write_file", { content: "one", path: join(tide, "a.txt") })).isError).toBeFalsy();
    expect((await use("edit_file", { edits: [{ new_text: "two", old_text: "one" }], path: join(tide, "a.txt") })).isError).toBeFalsy();
    expect(readFileSync(join(tide, "a.txt"), "utf8")).toBe("two");
    expect(asked).toEqual([]);
  });

  it("an ask folder: the person is asked once; yes opens it for the run, reads and writes", async () => {
    const chat = dir("chat");
    const old = dir("old");
    const { asked, use } = setup({ askRoots: [{ label: "old", path: old }], chat, open: [], person: async () => true });

    expect((await use("write_file", { content: "x", path: join(old, "n.txt") })).isError).toBeFalsy();
    expect(readFileSync(join(old, "n.txt"), "utf8")).toBe("x");
    // the second use of the same folder is not asked again
    expect((await use("write_file", { content: "y", path: join(old, "m.txt") }, "c2")).isError).toBeFalsy();
    await use("read_file", { path: join(old, "n.txt") }, "c3");
    expect(asked).toEqual([{ folder: old, target: join(old, "n.txt"), tool: "write_file" }]);
  });

  it("an ask folder the person refuses: nothing is written, the model is told, and it is not asked twice for the same call", async () => {
    const chat = dir("chat");
    const old = dir("old");
    const { asked, use } = setup({ askRoots: [{ label: "old", path: old }], chat, open: [], person: async () => false });
    const out = await use("write_file", { content: "x", path: join(old, "n.txt") });

    expect(out.isError).toBe(true);
    expect(out.content).toContain("the person did not allow");
    expect(existsSync(join(old, "n.txt"))).toBe(false);
    // a no holds for the rest of the run: the same folder is not asked about again
    expect((await use("read_file", { path: join(old, "TODO.md") }, "c2")).content).toContain("the person did not allow");
    expect(asked).toHaveLength(1);
  });

  it("nobody to ask (headless, no approval channel): refused with a message that says so, for reads and writes", async () => {
    const chat = dir("chat");
    const old = dir("old");
    const { use } = setup({ askRoots: [{ label: "old", path: old }], chat, open: [], person: null });
    const written = await use("write_file", { content: "x", path: join(old, "n.txt") });
    const read = await use("read_file", { path: join(old, "TODO.md") }, "c2");

    for (const out of [written, read]) {
      expect(out.isError).toBe(true);
      expect(out.content).toContain("nobody to ask");
      expect(out.content).toContain(old);
    }

    expect(existsSync(join(old, "n.txt"))).toBe(false);
  });

  it("a path in the chat's folder, a root, or outside every folder is never an ask-folder question", async () => {
    const chat = dir("chat");
    const old = dir("old");
    const other = dir("other");
    const { asked, use } = setup({ askRoots: [{ label: "old", path: old }], chat, open: [], person: async () => true });

    expect((await use("write_file", { content: "x", path: join(chat, "n.txt") })).isError).toBeFalsy();
    // outside every folder: the existing refusal stays (no new rule, no new question)
    expect((await use("write_file", { content: "x", path: join(other, "n.txt") }, "c2")).isError).toBe(true);
    expect(asked).toEqual([]);
  });

  it("a .. path or a link cannot slip into an ask folder unasked", async () => {
    const chat = dir("chat");
    const old = dir("old");
    const { asked, use } = setup({ askRoots: [{ label: "old", path: old }], chat, open: [], person: async () => false });

    await use("read_file", { path: `${chat}/../${old.split("/").pop()}/TODO.md` });
    expect(asked).toHaveLength(1);
  });
});

describe("the approval gate asks about a folder", () => {
  const answering = (decision: "once" | "all" | "remember" | "refuse"): { responder: Responder; seen: ApprovalRequest[] } => {
    const seen: ApprovalRequest[] = [];

    return { responder: { answer: async (request) => (seen.push(request), { decision, source: "person" as const }) }, seen };
  };

  it("sends a folder request (kind folder) and the same answer events; a yes is true, a no is false", async () => {
    const sink = collector();
    const yes = answering("once");
    const gate = new ApprovalGate("ask", yes.responder, sink);

    expect(await gate.reviewFolder("read_file", "/w/old/TODO.md", "old: /w/old")).toBe(true);
    expect(yes.seen[0]).toMatchObject({ command: "read_file /w/old/TODO.md", folder: "old: /w/old", kind: "folder", tool: "read_file" });
    expect(sink.events.find((e): e is ApprovalRequestEvent => e.event === "approval_request")).toMatchObject({ kind: "folder" });
    expect(await new ApprovalGate("ask", answering("refuse").responder, collector()).reviewFolder("read_file", "/w/old/x", "old")).toBe(false);
    expect(await new ApprovalGate("ask", null, collector()).reviewFolder("read_file", "/w/old/x", "old")).toBe(false);
  });

  it("`approve all` covers a folder too", async () => {
    expect(await new ApprovalGate("all", null, collector()).reviewFolder("read_file", "/w/old/x", "old")).toBe(true);
  });

  it("the terminal prompt says it is about a folder, and nothing in it can pass for an option", () => {
    const text = folderPromptText({ command: "read_file /w/old/a\nb", flagged: null, folder: "old: /w/old", grants: [], id: 1, kind: "folder", timeoutSec: 0, tool: "read_file" });

    expect(text).toContain("a folder attached to this project that asks first");
    expect(text).toContain("a\\nb");
    expect(text).not.toContain("run this shell command");
  });
});
