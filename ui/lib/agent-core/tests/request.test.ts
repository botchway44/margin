// The request builder, with values worked out by hand (the agent-core-cli plan (not in this repo) S3). The app's goldens pin the whole request; these pin each part.
import { beforeEach, describe, expect, it } from "vitest";
import {
  apiOptionsFromSettings,
  AttachmentType,
  authHeaders,
  buildChatBody,
  repairForSend,
  toPreEncodeBody,
  ContentPartType,
  estimateRequestTokens,
  finalizeRequest,
  finishRequestMessages,
  fitRequest,
  foldPinNotes,
  jsonHeaders,
  normalizeRequest,
  REASONING_EFFORT_TOKENS,
  REMOVED_NOTE,
  resetTrimMemory,
  RUN_JOB_BLOCK_START,
  storedTextToApi,
  thinkingOptions,
  withNotes,
  withoutImages,
  type ApiChatMessageData,
  type ChatBodyTool,
  type CoreMessage,
  type RequestNotes
} from "../src/index.js";

const NO_NOTES: RequestNotes = { fallback: "", folder: "", google: "", jobConnectors: "", learning: "", pinned: "" };
const user = (content: string): ApiChatMessageData => ({ content, role: "user" });
const tool = (content: string, id: string): ApiChatMessageData => ({ content, role: "tool", tool_call_id: id });

function stored(over: Partial<CoreMessage>): CoreMessage {
  return { children: [], content: "", convId: "c1", id: "m", parent: null, role: "user", timestamp: 1, type: "text", ...over };
}

beforeEach(() => resetTrimMemory());

describe("buildChatBody", () => {
  it("writes the fields in the app's order, and leaves unset ones out", () => {
    const body = buildChatBody({ messages: [user("hi")], options: { stream: true, model: "m1", temperature: 0.5 } });

    expect(Object.keys(JSON.parse(JSON.stringify(body)))).toEqual([
      "messages", "return_progress", "sse_ping_interval", "stream", "model", "reasoning_format", "reasoning_control", "temperature"
    ]);
    expect(body.return_progress).toBe(true);
    expect(body.sse_ping_interval).toBe(1);
    expect(body.reasoning_format).toBe("auto");
    expect(body.reasoning_control).toBe(true);
  });

  it("a call that does not stream has no progress fields; reasoning parsing off sends none", () => {
    const body = buildChatBody({ messages: [], options: { stream: false, disableReasoningParsing: true } });

    expect(JSON.parse(JSON.stringify(body))).toEqual({ messages: [], stream: false, reasoning_format: "none", reasoning_control: true });
  });

  it("max_tokens: a number goes as it is, 0 and null mean no limit (-1)", () => {
    const of = (max: number | null) => buildChatBody({ messages: [], options: { max_tokens: max } }).max_tokens;

    expect(of(256)).toBe(256);
    expect(of(0)).toBe(-1);
    expect(of(null)).toBe(-1);
  });

  it("samplers: a ; separated string is split and blanks dropped; a list goes as it is", () => {
    expect(buildChatBody({ messages: [], options: { samplers: "top_k; ;temperature" } }).samplers).toEqual(["top_k", "temperature"]);
    expect(buildChatBody({ messages: [], options: { samplers: ["a", "b"] } }).samplers).toEqual(["a", "b"]);
  });

  it("thinking: an explicit choice injects the kwarg (false included), the effort and the budget go under their names", () => {
    const body = buildChatBody({ messages: [], options: { enableThinking: false, reasoningEffort: "high", thinkingBudgetTokens: 512 } });

    expect(body.chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(body.reasoning_effort).toBe("high");
    expect(body.thinking_budget_tokens).toBe(512);
    expect(buildChatBody({ messages: [], options: {} }).chat_template_kwargs).toBeUndefined();
  });

  it("continuing the last message turns the generation prompt off", () => {
    const body = buildChatBody({ messages: [], options: { continueFinalMessage: true } });

    expect(body.continue_final_message).toBe(true);
    expect(body.add_generation_prompt).toBe(false);
  });

  it("the tools list is left out when empty and kept in order otherwise", () => {
    const a: ChatBodyTool = { type: "function", function: { name: "a", parameters: {} } };
    const b: ChatBodyTool = { type: "function", function: { name: "b" } };

    expect(buildChatBody({ messages: [], options: {}, tools: [] }).tools).toBeUndefined();
    expect(buildChatBody({ messages: [], options: {}, tools: [a, b] }).tools).toEqual([a, b]);
  });

  it("the person's own JSON goes last and wins; unreadable JSON is reported and left out", () => {
    const body = buildChatBody({ messages: [], options: { temperature: 0.5, custom: '{"temperature":1.5,"extra":7}' } });

    expect(body.temperature).toBe(1.5);
    expect(Object.keys(body).slice(-2)).toEqual(["temperature", "extra"]);

    const errors: Error[] = [];
    const bad = buildChatBody({ messages: [], options: { custom: "{nope", temperature: 0.5 }, onCustomError: (e) => errors.push(e) });

    expect(errors.length).toBe(1);
    expect(bad.temperature).toBe(0.5);
  });

  it("a message with no content (an assistant that only calls tools) goes with no content field", () => {
    const calls = [{ id: "t1", type: "function", function: { name: "f", arguments: "{}" } }];
    const body = buildChatBody({ messages: [{ role: "assistant", tool_calls: calls }], options: {} });

    expect(JSON.parse(JSON.stringify(body)).messages[0]).toEqual({ role: "assistant", tool_calls: calls });
  });

  it("messages keep content, role, tool fields; reasoning goes back unless excluded", () => {
    const messages: ApiChatMessageData[] = [{ content: "a", role: "assistant", reasoning_content: "why" }];

    expect(buildChatBody({ messages, options: {} }).messages[0].reasoning_content).toBe("why");
    expect(buildChatBody({ messages, options: { excludeReasoningFromContext: true } }).messages[0].reasoning_content).toBeUndefined();
  });
});

describe("withoutImages", () => {
  const text = { type: ContentPartType.TEXT, text: "see" };
  const image = { type: ContentPartType.IMAGE_URL, image_url: { url: "data:x" } };

  it("drops the pictures, tells for each, and a single text part becomes a string", () => {
    let told = 0;
    const out = withoutImages([{ role: "user", content: [text, image, image] }], () => told++);

    expect(told).toBe(2);
    expect(out[0].content).toBe("see");
  });

  it("does not touch the messages it is given", () => {
    const input: ApiChatMessageData[] = [{ role: "user", content: [text, image] }];

    withoutImages(input);
    expect(input[0].content).toEqual([text, image]);
  });
});

describe("thinking and options from settings", () => {
  it("default sends nothing; off turns thinking off with no budget", () => {
    expect(thinkingOptions({ effort: "default", templateLevels: [] })).toEqual({});
    expect(thinkingOptions({ effort: "off", templateLevels: [] })).toEqual({ enableThinking: false });
  });

  it("a level the template honors goes as the effort, others as a token budget (low 512, medium 2048, high 8192), max sends no budget", () => {
    expect(thinkingOptions({ effort: "high", templateLevels: ["high", "low"] })).toEqual({ enableThinking: true, reasoningEffort: "high" });
    expect(thinkingOptions({ effort: "low", templateLevels: [] })).toEqual({ enableThinking: true, thinkingBudgetTokens: 512 });
    expect(thinkingOptions({ effort: "medium", templateLevels: [] }).thinkingBudgetTokens).toBe(2048);
    expect(thinkingOptions({ effort: "high", templateLevels: [] }).thinkingBudgetTokens).toBe(8192);
    expect(thinkingOptions({ effort: "max", templateLevels: [] })).toEqual({ enableThinking: true });
  });

  it("the token budgets are pinned: low 512, medium 2048, high 8192, max unlimited (-1), none for the others", () => {
    expect(REASONING_EFFORT_TOKENS).toEqual({ high: 8192, low: 512, max: -1, medium: 2048 });
    expect(thinkingOptions({ effort: "low", templateLevels: [] }).thinkingBudgetTokens).toBe(512);
    expect(thinkingOptions({ effort: "medium", templateLevels: [] }).thinkingBudgetTokens).toBe(2048);
    expect(thinkingOptions({ effort: "high", templateLevels: [] }).thinkingBudgetTokens).toBe(8192);
    expect(thinkingOptions({ effort: "minimal", templateLevels: [] }).thinkingBudgetTokens).toBeUndefined();
    expect(thinkingOptions({ effort: "xhigh", templateLevels: [] }).thinkingBudgetTokens).toBeUndefined();
  });

  it("numbers come from text, empty values are skipped, switches and lists are read", () => {
    const options = apiOptionsFromSettings(
      { temperature: "0.7", top_k: 40, top_p: "", min_p: null, max_tokens: "0", samplers: "top_k;temperature", backend_sampling: true,
        disableReasoningParsing: true, customJson: '{"a":1}' },
      { effort: "default", templateLevels: [] }
    );

    expect(options).toEqual({ temperature: 0.7, top_k: 40, max_tokens: 0, samplers: "top_k;temperature", backend_sampling: true,
      disableReasoningParsing: true, custom: '{"a":1}' });
  });
});

describe("notes", () => {
  const notes: RequestNotes = { ...NO_NOTES, fallback: "PRINCIPLES", learning: "ME", pinned: "PINS", jobConnectors: "JOBS" };

  it("adds a system message with the parts in the app's order, joined by a blank line", () => {
    expect(withNotes([user("hi")], notes)).toEqual([{ content: "PRINCIPLES\n\nME\n\nPINS\n\nJOBS", role: "system" }, user("hi")]);
  });

  it("the person's own system message wins: no principles, the rest go in front of it", () => {
    const out = withNotes([{ role: "system", content: "Be brief." }, user("hi")], notes);

    expect(out[0].content).toBe("ME\n\nPINS\n\nJOBS\n\nBe brief.");
  });

  it("a run chat's job note is the store's, so the principles still go first", () => {
    const out = withNotes([{ role: "system", content: `${RUN_JOB_BLOCK_START} x` }], notes);

    expect(out[0].content).toBe(`PRINCIPLES\n\nME\n\nPINS\n\nJOBS\n\n${RUN_JOB_BLOCK_START} x`);
  });

  it("goes in once: a request rebuilt from its own output is returned as it is; no notes, no change", () => {
    const once = withNotes([user("hi")], notes);

    expect(withNotes(once, notes)).toBe(once);

    const plain = [user("hi")];

    expect(withNotes(plain, NO_NOTES)).toBe(plain);
  });
});

describe("pin notes after a compaction", () => {
  const node = stored({ id: "n", type: "compaction", content: "summary", timestamp: 100 });
  const old = stored({ id: "a", pinDelta: "PIN", pinSeen: "[]", timestamp: 50 });
  const kept = stored({ id: "b", pinDelta: "PIN2", timestamp: 150 });

  it("once the block was built after the compaction, the older steps lose their notes", () => {
    const out = foldPinNotes([node, old, kept], () => 120);

    expect(out[1].pinDelta).toBeUndefined();
    expect(out[1].pinSeen).toBeUndefined();
    expect(out[2].pinDelta).toBe("PIN2");
  });

  it("until then (block older, or none held) the notes stay", () => {
    expect(foldPinNotes([node, old], () => 99)[1].pinDelta).toBe("PIN");
    expect(foldPinNotes([node, old], () => undefined)[1].pinDelta).toBe("PIN");
  });
});

describe("a stored message as the request carries it", () => {
  it("a pin delta rides on the tail of a user message only", () => {
    expect(storedTextToApi(stored({ content: "q", pinDelta: "D" })).content).toBe("q\n\nD");
    expect(storedTextToApi(stored({ role: "assistant", content: "a", pinDelta: "D" })).content).toBe("a");
  });

  it("a tool result keeps its call id; an assistant keeps its reasoning and readable tool calls; unreadable ones are ignored", () => {
    expect(storedTextToApi(stored({ role: "tool", content: "r", toolCallId: "t1" }))).toEqual({ content: "r", role: "tool", tool_call_id: "t1" });

    const calls = JSON.stringify([{ id: "t1", type: "function", function: { name: "f", arguments: "{}" } }]);
    const withCalls = storedTextToApi(stored({ role: "assistant", content: "", reasoningContent: "why", toolCalls: calls }));

    expect(withCalls.reasoning_content).toBe("why");
    expect(withCalls.tool_calls?.[0].id).toBe("t1");
    expect(storedTextToApi(stored({ role: "assistant", content: "a", toolCalls: "{broken" }))).toEqual({ content: "a", role: "assistant" });
  });
});

describe("normalizeRequest and finishRequestMessages", () => {
  it("drops an empty system message, then puts the notes in", () => {
    const out = finishRequestMessages([{ role: "system", content: "  " }, user("hi")], { ...NO_NOTES, learning: "ME" });

    expect(out).toEqual([{ content: "ME", role: "system" }, user("hi")]);
  });

  it("a trailing unanswered tool call is cut off the request", () => {
    const calls = [{ id: "t1", type: "function", function: { name: "f", arguments: "{}" } }];
    const out = finishRequestMessages([user("hi"), { role: "assistant", content: "", tool_calls: calls }], NO_NOTES);

    expect(out).toEqual([user("hi")]);
  });

  it("a message with attachments is refused by name, never sent as its text alone", () => {
    const withPicture = stored({ id: "m7", content: "look", extra: [{ type: AttachmentType.IMAGE, name: "a.png", base64Url: "data:x" }] });

    expect(() => normalizeRequest({ branch: [withPicture], notes: NO_NOTES })).toThrow(/message m7 carries 1 attachment/);
    expect(normalizeRequest({ branch: [stored({ id: "m8", content: "plain", extra: [] })], notes: NO_NOTES })).toEqual([user("plain")]);
  });

  it("goes from the stored branch with the pin delta in, in order", () => {
    const out = normalizeRequest({ branch: [stored({ id: "1", content: "q", pinDelta: "D" })], notes: { ...NO_NOTES, pinned: "P" } });

    expect(out).toEqual([{ content: "P", role: "system" }, { content: "q\n\nD", role: "user" }]);
  });
});

describe("fitting the window", () => {
  // four tool results of 3500 characters are 1000 tokens each (3.5 characters per token); window 1000 allows floor(1000 * 0.85) = 850
  const big = "x".repeat(3500);
  const long = (): ApiChatMessageData[] => [user("q"), tool(big, "1"), tool(big, "2"), tool(big, "3"), tool(big, "4")];
  const on = { compactionAuto: true };

  it("the oldest results are stubbed (not the newest two) and the rest is cut to fit under the limit", () => {
    const out = fitRequest(long(), { settings: on, windowTokens: 1000 });

    expect(out[1].content).toBe(REMOVED_NOTE(3500));
    expect(out[2].content).toBe(REMOVED_NOTE(3500));
    expect(estimateRequestTokens(out)).toBeLessThanOrEqual(850);
    expect(out[4].content?.length).toBeLessThan(3500);
    expect(out[0]).toEqual(user("q"));
  });

  it("the limit is 85% of the window: a request of 831 tokens fits a 1000 token window (limit 850) and is cut at 80% (800)", () => {
    // one user token plus one tool result of 2905 characters: ceil(2905 / 3.5) = 830, so 831 in all
    const messages = [user("q"), tool("x".repeat(2905), "1")];

    expect(estimateRequestTokens(messages)).toBe(831);
    expect(fitRequest(messages, { settings: on, windowTokens: 1000 })).toBe(messages);

    // 1 token more than the limit 850 (a 1,000 token window): cut
    const over = [user("q"), tool("x".repeat(2990), "1")];

    expect(estimateRequestTokens(over)).toBe(856);
    expect(fitRequest(over, { settings: on, windowTokens: 1000 })[1].content?.length).toBeLessThan(2990);
    // the whole saved settings (with a key) are accepted and only the auto-compact keys are read
    const saved = { ...on, apiKey: "k" };

    expect(fitRequest(over, { settings: saved, windowTokens: 1000 })[1].content?.length).toBeLessThan(2990);
  });

  it("a request that fits is returned as it is; so is one with an unknown window", () => {
    const short = [user("q"), tool("small", "1")];

    expect(fitRequest(short, { settings: on, windowTokens: 1000 })).toBe(short);

    const messages = long();

    expect(fitRequest(messages, { settings: on, windowTokens: null })).toBe(messages);
  });

  it("with auto-compact Off a too-big request is still cut at send time (nothing is summarized: fitRequest only cuts tool results)", () => {
    const messages = long();
    const out = fitRequest(messages, { settings: { compactionAuto: false }, windowTokens: 1000 });

    expect(out).not.toBe(messages);
    expect(estimateRequestTokens(out)).toBeLessThanOrEqual(850);
    expect(fitRequest([user("q"), tool("small", "1")], { settings: { compactionAuto: false }, windowTokens: 1000 })[1].content).toBe("small");
  });

  it("finalizeRequest fits, drops pictures for a model that cannot see, and writes the body", () => {
    const image = { type: ContentPartType.IMAGE_URL, image_url: { url: "u" } };
    const body = finalizeRequest({
      messages: [{ role: "user", content: [{ type: ContentPartType.TEXT, text: "see" }, image] }],
      options: { stream: true },
      settings: on,
      visionInput: false,
      windowTokens: 1000
    });

    expect(body.messages[0].content).toBe("see");
    expect(body.stream).toBe(true);
  });
});

describe("repairForSend", () => {
  const call = (id: string, args: string): ApiChatMessageData => ({
    role: "assistant",
    content: "",
    tool_calls: [{ id, type: "function", function: { name: "read_file", arguments: args } }]
  });
  const result = (id: string): ApiChatMessageData => ({ role: "tool", content: "ok", tool_call_id: id });

  it("drops a call with cut-off arguments and its result, and gives empty arguments {}", () => {
    const out = repairForSend([user("go"), call("a", '{"path": "a.t'), result("a"), call("b", ""), result("b"), user("next")]);

    expect(out.filter((m) => m.role === "tool").map((m) => m.tool_call_id)).toEqual(["b"]);
    expect(out.flatMap((m) => m.tool_calls ?? []).map((c) => [c.id, c.function?.arguments])).toEqual([["b", "{}"]]);
  });

  it("drops empty system messages and a trailing assistant with nothing in it, and puts no notes in", () => {
    const out = repairForSend([{ role: "system", content: "  " }, user("go"), { role: "assistant", content: "" }]);

    expect(out).toEqual([user("go")]);
  });
});

describe("pre-encode body and headers", () => {
  it("is the send's own body with n_predict 0, no stream and no token limit: the same prompt fields, so the server caches the very prefix", () => {
    const send = buildChatBody({
      messages: [user("hi")],
      options: { stream: true, model: "m", enableThinking: false, reasoningEffort: "high", max_tokens: 50, excludeReasoningFromContext: true },
      tools: []
    });
    const warm = toPreEncodeBody(send);

    expect(warm.n_predict).toBe(0);
    expect(warm.stream).toBe(false);
    expect(warm.max_tokens).toBeUndefined();
    expect(warm.return_progress).toBeUndefined();
    expect(warm.sse_ping_interval).toBeUndefined();
    expect({ ...warm, max_tokens: send.max_tokens, n_predict: undefined, return_progress: send.return_progress, sse_ping_interval: send.sse_ping_interval, stream: send.stream }).toEqual({ ...send, n_predict: undefined });
    expect(warm.chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(send.max_tokens).toBe(50);
  });

  it("the Bearer header goes only for a key with something in it", () => {
    expect(authHeaders("  sk ")).toEqual({ Authorization: "Bearer sk" });
    expect(authHeaders("   ")).toEqual({});
    expect(jsonHeaders(undefined)).toEqual({ "Content-Type": "application/json" });
    expect(jsonHeaders("k")).toEqual({ "Content-Type": "application/json", Authorization: "Bearer k" });
  });
});
