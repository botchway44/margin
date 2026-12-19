// C-468 slice D: a mid-run history bigger than the summary model's window is summarized in chunks first
// (agent-core's reduceForSummary) and merged in the one final summary call; a history that fits is sent exactly as before.
import { MessageRole, resetTokenScale, resetTrimMemory, type ApiChatMessageData } from "@margin/agent-core";
import { beforeEach, describe, expect, it } from "vitest";
import { createMidRun } from "../../src/midrun.js";
import type { StoreClient } from "../../src/store-client.js";

function steps(count: number): ApiChatMessageData[] {
	const out: ApiChatMessageData[] = [];

	for (let i = 0; i < count; i += 1) {
		out.push({ content: "", role: MessageRole.ASSISTANT, tool_calls: [{ function: { arguments: "{}", name: "read_file" }, id: `c${i}`, type: "function" }] });
		out.push({ content: `result-${i}-` + "x".repeat(8_990), role: MessageRole.TOOL, tool_call_id: `c${i}` });
	}

	return out;
}

// windowTokens 20_000: the auto-compact point is 14_000, the summary window is min(floor(20_000 * 0.75), 15_000) = 15_000
function setup() {
	const calls: Array<{ messages: Array<{ content?: string; role: string }>; prompt: string }> = [];
	const failures = { count: 0 };
	const store = {
		summaryInputLimit: async () => 15_000,
		summarize: async (messages: Array<{ content?: string; role: string }>, prompt: string) => {
			calls.push({ messages, prompt });

			return { model: "summary", summary: `chunk summary ${calls.length}` };
		},
	} as unknown as StoreClient;
	const midRun = createMidRun({
		failures,
		notes: () => ({ folderText: "", text: "" }) as never,
		settings: {},
		sink: { emit: () => undefined } as never,
		store,
		threshold: null,
		windowTokens: 20_000,
	});

	return { calls, failures, midRun };
}

beforeEach(() => {
	resetTokenScale();
	resetTrimMemory();
});

describe("mid-run compaction of a history bigger than the summary window", () => {
	it("sends a history that fits exactly as before: one summary call, no chunking", async () => {
		const { calls, failures, midRun } = setup();
		const older = "older ".repeat(6_400);
		const sent = [
			{ content: "You are a coding assistant.", role: MessageRole.SYSTEM },
			{ content: older, role: MessageRole.USER },
			{ content: "newest ".repeat(3_000), role: MessageRole.USER },
		];
		const out = await midRun.prepare("c", sent);

		expect(failures.count).toBe(0);
		expect(calls).toHaveLength(1);
		expect(calls[0].messages).toEqual([{ content: older, role: MessageRole.USER }]);
		expect(JSON.stringify(out)).toContain("chunk summary 1");
	});

	it("summarizes a history too big for the window in chunks, then merges them in one final call", async () => {
		const { calls, failures, midRun } = setup();
		const older = steps(8);
		const sent = [
			{ content: "You are a coding assistant.", role: MessageRole.SYSTEM },
			...older,
			{ content: "newest ".repeat(3_000), role: MessageRole.USER },
		];
		const out = await midRun.prepare("c", sent);
		const chunkCalls = calls.slice(0, -1);
		const final = calls.at(-1);

		expect(failures.count).toBe(0);
		// at least two chunk calls plus the one final merge call
		expect(calls.length).toBeGreaterThanOrEqual(3);
		// the chunks cover the older part exactly: nothing dropped, nothing duplicated, order kept
		expect(chunkCalls.flatMap((call) => call.messages)).toEqual(older);
		// the final call merges the chunk summaries; the raw tool results are gone from it
		const text = JSON.stringify(final?.messages);

		expect(text).toContain("chunk summary 1");
		expect(text).toContain("chunk summary 2");
		expect(text).not.toContain("result-0-");
		expect(JSON.stringify(out)).toContain("chunk summary");
	});
});
