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
