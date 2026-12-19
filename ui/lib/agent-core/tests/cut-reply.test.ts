// C-468 G: when a reply is cut by the window, and not by the person's max_tokens.
import { describe, expect, it } from "vitest";
import { CUT_NOTE, cutByWindow, cutContinuation } from "../src/cut-reply.js";

describe("cutByWindow", () => {
	it("is true when prompt (processed + cached) and reply reach the window", () => {
		expect(cutByWindow({ cache_n: 40000, predicted_n: 8000, prompt_n: 17400 }, 65536)).toBe(true);
		expect(cutByWindow({ predicted_n: 5, prompt_n: 65531 }, 65536)).toBe(true);
	});

	it("is false for a max_tokens cut (the window had room), an unknown window, or no counts", () => {
		expect(cutByWindow({ cache_n: 1000, predicted_n: 4096, prompt_n: 2000 }, 65536)).toBe(false);
		expect(cutByWindow({ predicted_n: 5, prompt_n: 65531 }, null)).toBe(false);
		expect(cutByWindow(undefined, 65536)).toBe(false);
		expect(cutByWindow({}, 65536)).toBe(false);
	});
});

describe("cutContinuation", () => {
	it("asks for the compaction and returns the note for a window cut; neither for a max_tokens cut", () => {
		let asked = 0;
		const hook = cutContinuation({ compact: () => void (asked += 1), windowTokens: () => 1000 });

		expect(hook({ timings: { predicted_n: 100, prompt_n: 100 } })).toBeNull();
		expect(asked).toBe(0);
		expect(hook({ timings: { predicted_n: 300, prompt_n: 700 } })).toBe(CUT_NOTE);
		expect(asked).toBe(1);
	});
});
