import { TokenCounter, type CounterDeps } from '#lib/services/token-count.ts';
import { describe, expect, it, vi } from 'vitest';

/** A fake model server: one token per 4 characters; a tools-aware template adds 10 tokens per tool. */
function server(over: Partial<CounterDeps> = {}) {
	const tokenize = vi.fn(async (text: string) => Math.ceil(text.length / 4));
	const applyTemplate = vi.fn(async (body: { tools?: object[] }) => 'x'.repeat(40 + (body.tools?.length ?? 0) * 40));
	const deps: CounterDeps = { applyTemplate, available: () => true, estimate: (t) => Math.ceil(t.length / 3.5), tokenize, ...over };

	return { applyTemplate, counter: new TokenCounter(deps), tokenize };
}

describe('TokenCounter: exact counts from the model server, rough ones only as a labelled fallback', () => {
	it('counts a text exactly through /tokenize', async () => {
		const { counter } = server();

		expect(await counter.count('a'.repeat(40))).toEqual({ exact: true, tokens: 10 });
	});

	it('counts each text once: the same text again is answered from the cache', async () => {
		const { counter, tokenize } = server();

		await counter.count('hello hello');
		await counter.count('hello hello');
		await counter.countMany(['hello hello', 'hello hello', 'other text']);

		expect(tokenize).toHaveBeenCalledTimes(2); // 'hello hello' and 'other text'
	});

	it('says "about" (exact false) when the model is not loaded, and does not even ask the server', async () => {
		const { counter, tokenize } = server({ available: () => false });

		expect(await counter.count('a'.repeat(35))).toEqual({ exact: false, tokens: 10 });
		expect(tokenize).not.toHaveBeenCalled();
	});

	it('falls back to the estimate when /tokenize fails, and stops asking for the rest of that batch', async () => {
		const tokenize = vi.fn(async () => null);
		const { counter } = server({ tokenize });
		const out = await counter.countMany(['aaaa', 'bbbbbb', 'cccccccc', 'dddddddddd']);

		expect(out.every((c) => c.exact === false && c.tokens > 0)).toBe(true);
		expect(tokenize.mock.calls.length).toBeLessThanOrEqual(4); // concurrency window only; never one failed call per text after the first failures
	});

	it('does not remember a rough count: when the model loads, the exact one is asked for', async () => {
		let loaded = false;
		const { counter, tokenize } = server({ available: () => loaded });

		expect((await counter.count('abcdefgh')).exact).toBe(false);
		loaded = true;

		expect(await counter.count('abcdefgh')).toEqual({ exact: true, tokens: 2 });
		expect(tokenize).toHaveBeenCalledTimes(1);
	});

	it('counts many texts and keeps their order', async () => {
		const { counter } = server();

		expect((await counter.countMany(['a'.repeat(4), 'a'.repeat(8), 'a'.repeat(12)])).map((c) => c.tokens)).toEqual([1, 2, 3]);
	});

	it('forgets the oldest texts past its limit, never growing without end', async () => {
		const { counter, tokenize } = server();
		const small = new TokenCounter({ applyTemplate: async () => null, available: () => true, estimate: () => 1, maxEntries: 3, tokenize });

		for (const t of ['a', 'b', 'c', 'd']) await small.count(t);
		await small.count('a');

		expect(tokenize).toHaveBeenCalledTimes(5); // 'a' was forgotten and asked again
		expect(counter).toBeDefined();
	});
});

describe('TokenCounter.countTools: the tool list costs what the template adds', () => {
	const tools = [{ function: { name: 'a' }, type: 'function' }, { function: { name: 'b' }, type: 'function' }];

	it('is the difference of the prompt with and without tools, exact', async () => {
		const { counter } = server();

		expect(await counter.countTools(tools)).toEqual({ exact: true, tokens: 20 }); // 2 tools x 40 chars / 4
	});

	it('is counted once per tool list', async () => {
		const { applyTemplate, counter } = server();

		await counter.countTools(tools);
		await counter.countTools(tools);

		expect(applyTemplate).toHaveBeenCalledTimes(2); // with and without, the first time only
	});

	it('is "about" when the template ignores tools (a build or template that cannot render them)', async () => {
		const { counter } = server({ applyTemplate: async () => 'x'.repeat(40) });
		const got = await counter.countTools(tools);

		expect(got.exact).toBe(false);
		expect(got.tokens).toBeGreaterThan(0);
	});

	it('is "about" when /apply-template fails, and nothing when there are no tools', async () => {
		const { counter } = server({ applyTemplate: async () => null });

		expect((await counter.countTools(tools)).exact).toBe(false);
		expect(await counter.countTools([])).toEqual({ exact: true, tokens: 0 });
	});

	it('is "about" when the model is not loaded', async () => {
		const { applyTemplate, counter } = server({ available: () => false });

		expect((await counter.countTools(tools)).exact).toBe(false);
		expect(applyTemplate).not.toHaveBeenCalled();
	});
});

describe('TokenCounter: another model has another tokenizer', () => {
	it('keeps counts apart per model: a switch asks the new model, switching back is cached', async () => {
		let model = 'a';
		let perChar = 4;
		const tokenize = vi.fn(async (text: string) => Math.ceil(text.length / perChar));
		const counter = new TokenCounter({ applyTemplate: async () => null, available: () => true, estimate: () => 1, scope: () => model, tokenize });

		expect((await counter.count('a'.repeat(40))).tokens).toBe(10);
		model = 'b';
		perChar = 2;

		expect((await counter.count('a'.repeat(40))).tokens).toBe(20); // not the other model's 10
		model = 'a';

		expect((await counter.count('a'.repeat(40))).tokens).toBe(10);
		expect(tokenize).toHaveBeenCalledTimes(2);
	});

	it('counts the tool list per model too', async () => {
		let model = 'a';
		let perTool = 40;
		const applyTemplate = async (body: { tools?: object[] }) => 'x'.repeat(40 + (body.tools?.length ?? 0) * perTool);
		const counter = new TokenCounter({ applyTemplate, available: () => true, estimate: (t) => t.length, scope: () => model, tokenize: async (t) => Math.ceil(t.length / 4) });
		const tools = [{ function: { name: 'a' }, type: 'function' }];

		expect((await counter.countTools(tools)).tokens).toBe(10);
		model = 'b';
		perTool = 80;

		expect((await counter.countTools(tools)).tokens).toBe(20);
	});
});

describe('TokenCounter.formatting: the template around the parts, from the whole next request', () => {
	const messages = [{ content: 'a'.repeat(40), role: 'system' }, { content: 'b'.repeat(40), role: 'user' }];

	// a template that wraps each message in 8 characters (2 tokens) and the whole in 16 (4 tokens)
	const lengthOf = (m: object): number => ('content' in m && typeof m.content === 'string' ? m.content.length : 0);
	const wrap = async (body: { messages: object[] }) => 'x'.repeat(16 + body.messages.reduce((n: number, m) => n + lengthOf(m) + 8, 0));
	const mk = (over: Partial<CounterDeps> = {}) => new TokenCounter({ applyTemplate: wrap, available: () => true, estimate: (t) => t.length, tokenize: async (t) => Math.ceil(t.length / 4), ...over });

	it('is the rendered whole request minus the counted parts, exact when the parts were', async () => {
		// whole = 16 + 2 x (40 + 8) = 112 chars = 28 tokens; parts = 10 + 10
		expect(await mk().formatting({ messages, partsExact: true, partsTokens: 20, tools: [] })).toEqual({ exact: true, tokens: 8 });
	});

	it('is "about" when a part was only estimated', async () => {
		expect((await mk().formatting({ messages, partsExact: false, partsTokens: 20, tools: [] })).exact).toBe(false);
	});

	it('does not depend on anything but the request: a pin added after the last reply is just one more message', async () => {
		const withPin = [...messages, { content: 'p'.repeat(40), role: 'system' }];

		expect(await mk().formatting({ messages: withPin, partsExact: true, partsTokens: 30, tools: [] })).toEqual({ exact: true, tokens: 10 });
	});

	it('falls back to a dummy-message measurement, marked "about", when the whole request cannot be rendered', async () => {
		const refuse = async (body: { messages: object[] }) => (body.messages.length > 2 ? null : wrap(body));
		const got = await mk({ applyTemplate: refuse }).formatting({ messages: [...messages, ...messages], partsExact: true, partsTokens: 40, tools: [] });

		expect(got.exact).toBe(false);
		expect(got.tokens).toBeGreaterThan(0);
	});

	it('is a small "about" guess when the model is not loaded or nothing renders', async () => {
		expect((await mk({ available: () => false }).formatting({ messages, partsExact: true, partsTokens: 20, tools: [] })).exact).toBe(false);
		expect((await mk({ applyTemplate: async () => null }).formatting({ messages, partsExact: true, partsTokens: 20, tools: [] })).exact).toBe(false);
	});
});
