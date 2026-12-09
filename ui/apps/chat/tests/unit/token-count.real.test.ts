// REAL SERVER: does TokenCounter agree with a running llama-server's own /tokenize and /apply-template?
// Skipped unless REAL_MODEL=1. Read-only: it posts texts to the tokenizer, no files, no store, no chat.
//   cd ui/apps/chat && REAL_MODEL=1 REAL_MODEL_URL=http://127.0.0.1:<throwaway port> npx vitest run --project=unit tests/unit/token-count.real.test.ts
// Use a throwaway llama-server on a spare port (never :8123). The tool-count check needs a chat template that renders `tools`
// (pass --chat-template-file with one when the model's own does not).
import { describe, expect, it } from 'vitest';

import { TokenCounter } from '#lib/services/token-count.ts';

const BASE = process.env.REAL_MODEL_URL ?? '';
const run = process.env.REAL_MODEL === '1' && BASE !== '' ? describe : describe.skip;
const post = async (path: string, body: object) => {
	const response = await fetch(`${BASE}${path}`, { body: JSON.stringify(body), headers: { 'content-type': 'application/json' }, method: 'POST' });

	return response.ok ? ((await response.json()) as { prompt?: string; tokens?: number[] }) : null;
};
const counter = new TokenCounter({
	applyTemplate: async (body) => (await post('/apply-template', body))?.prompt ?? null,
	available: () => true,
	estimate: (text) => Math.ceil(text.length / 3.5),
	tokenize: async (text) => (await post('/tokenize', { add_special: false, content: text }))?.tokens?.length ?? null
});

run('TokenCounter against a real llama-server', () => {
	it('counts exactly what the server\'s own tokenizer counts', async () => {
		const text = 'The quick brown fox jumps over the lazy dog. '.repeat(20);
		const direct = (await post('/tokenize', { add_special: false, content: text }))?.tokens?.length;

		expect(direct).toBeGreaterThan(50);
		expect(await counter.count(text)).toEqual({ exact: true, tokens: direct });
	});

	it('counts a tool list as what the template adds, and it grows with more tools', async () => {
		const tool = (name: string) => ({ function: { description: `does ${name}`, name, parameters: { properties: { path: { type: 'string' } }, type: 'object' } }, type: 'function' });
		const one = await counter.countTools([tool('read_file')]);
		const three = await counter.countTools([tool('read_file'), tool('write_file'), tool('grep_search')]);

		expect(one.exact).toBe(true);
		expect(three.tokens).toBeGreaterThan(one.tokens);
	});
});
