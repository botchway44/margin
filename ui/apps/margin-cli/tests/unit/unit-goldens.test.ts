// margin-cli's request builder against the app's UNIT goldens (ui/apps/chat/tests/unit/request-golden/golden/*.json, B1's): the app builds each of these
// requests from a stored chat, its notes and its settings; the same stored chat, notes and settings go through margin-cli's builder here and the request
// must be the same, byte for byte (key order too). This is what pins the me/ notes in the system message, the reasoning left out of the history, the cut at
// a compaction with its ledger and manifest, and the trim to the window, in the app's own words, not in text this test computes itself.
// The chats are written out here as the scenarios (tests/unit/request-golden/scenarios*.ts) write them; a mistake would show as a difference.
import { MessageRole, MessageType, setEpisodesDir, sliceAtLastCompaction, type CoreMessage } from "@margin/agent-core";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isRecord, parseJson, type JsonObject, type JsonValue } from "../../src/json.js";
import { createRealBuilder } from "../../src/real-builder.js";
import type { ChatContext } from "../../src/request-builder.js";
import { DEFAULT_SETTINGS } from "../../src/run-options.js";
import { findRepoRoot } from "../../src/stack.js";
import { v1Definitions } from "../../src/tools/index.js";
import { firstDifference, shellTools, withoutJobsPart } from "../helpers/golden.js";

const DESKTOP_GOLDENS = join(findRepoRoot(), "desktop", "test", "golden", "requests");
const GOLDENS = join(findRepoRoot(), "ui", "apps", "chat", "tests", "unit", "request-golden", "golden");
const ME_NOTES = "ME/rules.md: the person likes worked examples first.\nME/progress.md: finished fractions last week.";
const T0 = 1_760_000_000_000;

function golden(name: string): { body: JsonObject; tools: JsonValue[] } {
  const file = parseJson(readFileSync(join(GOLDENS, `${name}.json`), "utf8"));
  const requests = isRecord(file) && Array.isArray(file.requests) ? file.requests : [];
  const body = isRecord(requests[0]) && isRecord(requests[0].body) ? requests[0].body : {};

  return { body, tools: Array.isArray(body.tools) ? body.tools : [] };
}

/** The principles the scenarios' fake store serves: the first paragraph of the golden's own system message (a fixture text). */
function principlesOf(body: JsonObject): string {
  const first = Array.isArray(body.messages) && isRecord(body.messages[0]) ? String(body.messages[0].content) : "";

  return first.slice(0, first.indexOf("\n\n"));
}

class Chat {
  private readonly rows: CoreMessage[] = [];

  constructor(private readonly conv: string) {}

  add(role: CoreMessage["role"], type: CoreMessage["type"], content: string, extra: Partial<CoreMessage> = {}): this {
    const previous = this.rows[this.rows.length - 1];

    this.rows.push({ children: [], content, convId: this.conv, id: `${this.conv}-m${this.rows.length}`, parent: previous?.id ?? null, role, timestamp: T0 + this.rows.length * 60_000, type, ...extra });

    return this;
  }

  root(system = ""): this {
    return this.add(MessageRole.SYSTEM, MessageType.ROOT, system);
  }

  user(content: string, extra: Partial<CoreMessage> = {}): this {
    return this.add(MessageRole.USER, MessageType.TEXT, content, extra);
  }

  assistant(content: string, extra: Partial<CoreMessage> = {}): this {
    return this.add(MessageRole.ASSISTANT, MessageType.TEXT, content, extra);
  }

  tool(callId: string, content: string): this {
    return this.add(MessageRole.TOOL, MessageType.TEXT, content, { toolCallId: callId });
  }

  list(): CoreMessage[] {
    return this.rows;
  }
}

function filler(topic: string, chars: number): string {
  let text = "";

  for (let n = 1; text.length < chars; n++) text += `Part ${n} of the ${topic} record: the figures were checked twice and the page numbers were written down. `;

  return text.trim();
}

/** What margin-cli sends for `branch`: the request builder's two steps, with the notes the scenario's store held. */
function sent(name: string, conv: string, branch: CoreMessage[], options: { settings?: JsonObject; windowTokens: number; effort?: string; pinsBuiltAt?: number }): string {
  const { body, tools } = golden(name);

  setEpisodesDir(conv, `/data/chats/${conv}/episodes`);

  const builder = createRealBuilder({ effort: options.effort, principles: principlesOf(body) });
  const context: ChatContext = {
    conversationId: conv,
    notes: { aliases: [], allowed: [], dataDir: null, episodesDir: `/data/chats/${conv}/episodes`, folderList: [], folderText: "", project: false, text: ME_NOTES },
    pinned: "",
    pinsBuiltAt: options.pinsBuiltAt,
    settings: { ...DEFAULT_SETTINGS, ...options.settings },
    windowTokens: options.windowTokens,
  };
  const messages = builder.normalize({ ...context, branch: sliceAtLastCompaction(branch) });

  return JSON.stringify(builder.finalize({ ...context, messages, tools: tools.filter(isRecord).map((t) => ({ function: isRecord(t.function) ? { description: String(t.function.description), name: String(t.function.name), parameters: isRecord(t.function.parameters) ? t.function.parameters : {} } : { name: "" }, type: "function" })) }));
}

/** The app's recorded request, minus the connector notes margin-cli has none of. */
function recorded(name: string): string {
  const { body } = golden(name);
  const messages = Array.isArray(body.messages) ? body.messages : [];

  return JSON.stringify({ ...body, messages: withoutJobsPart(messages) });
}

function thinkingChat(conv: string): CoreMessage[] {
  return new Chat(conv)
    .root()
    .user("Is 91 prime?")
    .assistant("No: 91 is 7 times 13.", { reasoningContent: "Try small primes: 2 no, 3 no, 5 no, 7 yes: 7 times 13 is 91." })
    .user("And 97?")
    .assistant("Yes, 97 is prime.", { reasoningContent: "Check 2, 3, 5, 7: none divide 97, and 11 squared is above 97." })
    .user("Write one more example, and keep going from where you stopped:")
    .list();
}

/** Same text, or the first place they differ (the app's own report). */
function same(actual: string, expected: string): string | null {
  return actual === expected ? null : (firstDifference(parseJson(expected), parseJson(actual)) ?? "differ");
}

describe("margin-cli's request equals the app's, for the stored chats of the app's unit goldens", () => {
  it("new-chat-default-principles: the principles, the drawings text and me/ in the system message", () => {
    const branch = new Chat("c-new").root().user("Explain how a heat pump works.").list();

    expect(same(sent("new-chat-default-principles", "c-new", branch, { windowTokens: 32768 }), recorded("new-chat-default-principles"))).toBeNull();
  });

  it("own-system-message: the person's own system message wins, the notes go in front of it, the sampling settings are read", () => {
    const own = "You are a patient maths tutor. Answer in short steps.";
    const branch = new Chat("c-own").root(own).user("What is half of 3/4?").assistant("Half of 3/4 is 3/8.").user("And a third of it?").list();

    expect(same(sent("own-system-message", "c-own", branch, { settings: { max_tokens: 1024, systemMessage: own, temperature: 0.7, top_p: 0.9 }, windowTokens: 32768 }), recorded("own-system-message"))).toBeNull();
  });

  it("reasoning-left-out: with the setting on, the earlier turns carry no reasoning text (and thinking off is sent)", () => {
    const branch = thinkingChat("c-reason");

    expect(same(sent("reasoning-left-out", "c-reason", branch, { effort: "off", settings: { excludeReasoningFromContext: true }, windowTokens: 32768 }), recorded("reasoning-left-out"))).toBeNull();
  });

  it("reasoning kept (the other direction): the same chat with the setting off sends each earlier turn's reasoning as reasoning_content, as the app's all-options golden does", () => {
    const { body } = golden("all-request-options");
    const expected = (Array.isArray(body.messages) ? body.messages : []).filter(isRecord).filter((m) => m.role === "assistant").map((m) => m.reasoning_content);
    const builder = createRealBuilder({ principles: principlesOf(body) });
    const context: ChatContext = { conversationId: "c-options", notes: { aliases: [], allowed: [], dataDir: null, episodesDir: null, folderList: [], folderText: "", project: false, text: ME_NOTES }, pinned: "", settings: DEFAULT_SETTINGS, windowTokens: 32768 };
    const chat = thinkingChat("c-options").concat(new Chat("c-options").assistant("A prime has exactly two divisors, for example 101 because", {}).list());
    const request = JSON.parse(JSON.stringify(builder.finalize({ ...context, messages: builder.normalize({ ...context, branch: chat }), tools: [] })));
    const given = request.messages.filter((m: JsonObject) => m.role === "assistant").map((m: JsonObject) => m.reasoning_content);

    expect(expected.filter(Boolean)).toHaveLength(2);
    expect(given).toEqual(expected);
  });

  it("after-compaction (tools on): the summary framed with its ledger and manifest, the kept steps, the pin note folded away once the block was rebuilt", () => {
    const conv = "c-compact";
    const c = new Chat(conv)
      .root()
      .user("Start a trip plan for Kumasi.")
      .assistant("Day one: arrive, check in, walk the market.")
      .user("Add the museum.", { pinDelta: '<pin-update-0123456789abcdef01234567>\nadded [you pinned]: "the trip is in June"\n</pin-update-0123456789abcdef01234567>', pinSeen: "[]" })
      .assistant("Day two: the museum in the morning.")
      .user("Book the hotel for three nights.")
      .assistant("Booked: three nights at the Hill Hotel.")
      .add(MessageRole.ASSISTANT, MessageType.COMPACTION, "The person plans a June trip to Kumasi: day one market, day two museum, hotel booked for three nights.", {
        kept: 4,
        ledger: "tool read_file ok /plans/kumasi.md\ntool notebook_search ok \"hotel\"",
        manifest: "Notes saved from this chat (open with read_file):\n- {dir}/trip-plan.md: the day-by-day plan",
      })
      .user("What was the invoice total again?");

    expect(same(sent("after-compaction", conv, c.list(), { pinsBuiltAt: Date.now(), windowTokens: 32768 }), recorded("after-compaction"))).toBeNull();
  });

  it("over-window-trim: three 14,000-character tool results in a 6,000-token window: the request is trimmed to 85%, old results stubbed", () => {
    const conv = "c-window";
    const c = new Chat(conv).root().user("Read the four ledgers and tell me which one is wrong.");

    for (let n = 1; n <= 4; n++) {
      c.assistant("", { toolCalls: JSON.stringify([{ function: { arguments: `{"path":"/work/ledger-${n}.txt"}`, name: "read_file" }, id: `call_${n}`, type: "function" }]) });
      c.tool(`call_${n}`, n === 4 ? "ledger 4: all lines add up." : filler(`ledger ${n}`, 14_000));
    }

    c.user("So which one is it?");

    expect(same(sent("over-window-trim", conv, c.list(), { settings: { top_k: 40 }, windowTokens: 6000 }), recorded("over-window-trim"))).toBeNull();
  });

  it("T1 with the shell: v1Definitions({write, shell, searchChats}) is the app's tool list cut to SHELL_TOOLS, same order, same bytes", async () => {
    const file = parseJson(readFileSync(join(DESKTOP_GOLDENS, "tool-round.json"), "utf8"));
    const requests = isRecord(file) && Array.isArray(file.requests) ? file.requests : [];
    const app = isRecord(requests[0]) && isRecord(requests[0].body) && Array.isArray(requests[0].body.tools) ? requests[0].body.tools : [];
    const expected = shellTools(app);
    // llama-server serves the five file tools and the two write tools; the shell is not served (the app runs it through the store's fence)
    const served = expected.filter((t) => isRecord(t) && isRecord(t.function) && ["edit_file", "file_glob_search", "grep_search", "read_file", "write_file"].includes(String(t.function.name))).map((definition) => ({ definition }));
    const fake: typeof fetch = async () => new Response(JSON.stringify(served), { status: 200 });
    const offered = await v1Definitions("http://127.0.0.1:41001", { searchChats: true, shell: true, write: true }, fake);
    const normal = (t: JsonValue): string => (isRecord(t) && isRecord(t.function) ? JSON.stringify({ function: { description: String(t.function.description), name: String(t.function.name), parameters: isRecord(t.function.parameters) ? t.function.parameters : {} }, type: "function" }) : "");

    expect(offered.map((d) => d.function.name)).toEqual(expected.map((t) => (isRecord(t) && isRecord(t.function) ? t.function.name : "")));
    expect(offered.map((d) => normal(JSON.parse(JSON.stringify(d))))).toEqual(expected.map(normal));
  });

  it("the shell needs the write group", async () => {
    await expect(v1Definitions("http://127.0.0.1:41001", { searchChats: true, shell: true, write: false }, async () => new Response("[]"))).rejects.toThrow("needs the write group");
  });
});
