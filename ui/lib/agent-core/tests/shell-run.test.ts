// runFencedShell: the store's stream in, the app's words out. A fake fetch stands in for the store.
import { describe, expect, it } from 'vitest';
import { runFencedShell, shellResultText, SHELL_UNAVAILABLE, type StorePorts } from '../src/index.js';

interface Sent {
	url: string;
	body: string;
	headers: Record<string, string>;
}

function ports(answer: () => Response | Promise<Response>, sent: Sent[] = [], resets: number[] = []): StorePorts {
	return {
		fetch: async (url, init) => {
			sent.push({ body: String(init?.body), headers: Object.fromEntries(new Headers(init?.headers).entries()), url: String(url) });

			return answer();
		},
		pageToken: async () => 'tok',
		resetToken: () => void resets.push(1),
		storeUrl: 'http://store'
	};
}

const lines = (...rows: object[]): Response => new Response(rows.map((r) => `${JSON.stringify(r)}\n`).join(''), { status: 200 });
const json = (status: number, body: object): Response => new Response(JSON.stringify(body), { status });

describe('runFencedShell', () => {
	it('posts to the stream route with the token and the conversation, approved false unless the caller says true, background never sent', async () => {
		const sent: Sent[] = [];

		await runFencedShell(ports(() => lines({ job: 1 }, { done: { exit_code: 0, output: 'x' } }), sent), { command: 'ls', timeout: 30.4 }, 'c1');

		expect(sent[0]?.url).toBe('http://store/api/shell/stream');
		expect(JSON.parse(sent[0]?.body ?? '{}')).toEqual({ approved: false, command: 'ls', timeout: 30 });
		expect(sent[0]?.headers).toMatchObject({ 'x-conversation-id': 'c1', 'x-margin-ui': 'tok' });
	});

	it('sends approved: true only when the caller passes exactly true', async () => {
		const flags: boolean[] = [];

		for (const approved of [true, false, undefined]) {
			const sent: Sent[] = [];

			await runFencedShell(ports(() => lines({ done: { exit_code: 0, output: 'x' } }), sent), { approved, command: 'ls' }, 'c1');
			flags.push(JSON.parse(sent[0]?.body ?? '{}').approved);
		}

		expect(flags).toEqual([true, false, false]);
	});

	it('the result is the app\'s shellResultText of the done line, with text and gap lines ignored', async () => {
		const done = { exit_code: 3, fence_refused: false, output: 'a\nb', timed_out: false };
		const run = await runFencedShell(ports(() => lines({ job: 7 }, { text: 'a\n' }, { gap: 5 }, { text: 'b' }, { done })), { command: 'x' }, 'c');

		expect(run.output).toEqual(shellResultText(done));
		expect(run).toMatchObject({ refusal: null, started: true });
		expect(run.answer?.exit_code).toBe(3);
	});

	it('a stream with no done line is an error that says it may have run', async () => {
		const run = await runFencedShell(ports(() => lines({ job: 1 }, { text: 'half' })), { command: 'x' }, 'c');

		expect(run.output.isError).toBe(true);
		expect(run.output.content).toContain('may have run');
		expect(run.answer).toBeNull();
	});

	it('maps 503, 429, 413, 403 and other refusals to the app\'s words, and never to a success', async () => {
		const resets: number[] = [];
		const via = async (status: number, body: object) => runFencedShell(ports(() => json(status, body), [], resets), { command: 'x' }, 'c');

		expect((await via(503, { error: 'no fence' })).output.content).toBe(SHELL_UNAVAILABLE);
		expect((await via(503, {})).refusal).toBe('store-503');
		expect((await via(429, {})).output.content).toBe('Too many commands are running. The command was not run.');
		expect((await via(413, {})).output.content).toBe('The command is too long. The command was not run.');
		expect((await via(403, { error: 'That command reaches Margin\'s private data, so it was not run.' })).output.content).toBe("That command reaches Margin's private data, so it was not run.");
		expect(resets).toHaveLength(1);
		expect((await via(400, { error: 'bad' })).output.content).toBe('bad The command was not run.');
		expect((await via(418, {})).output.content).toBe('The store refused the command (418). The command was not run.');

		for (const status of [403, 429, 413, 400]) expect(await via(status, {})).toMatchObject({ refusal: 'store-4xx', started: false, output: { isError: true } });
	});

	it('a store that cannot be reached is "not run"; an abort is thrown', async () => {
		const down: StorePorts = { ...ports(() => json(200, {})), fetch: async () => Promise.reject(new TypeError('fetch failed')) };

		expect((await runFencedShell(down, { command: 'x' }, 'c')).output.content).toBe('The chat store could not be reached. The command was not run.');

		const aborted = new AbortController();

		aborted.abort();

		const gone: StorePorts = { ...ports(() => json(200, {})), fetch: async () => Promise.reject(new DOMException('x', 'AbortError')) };

		await expect(runFencedShell(gone, { command: 'x' }, 'c', aborted.signal)).rejects.toThrow();
	});

	it('reads the survivors count of the done line, and says the status of a refusal', async () => {
		const done = { exit_code: 0, output: 'x', survivors: 2 };

		expect((await runFencedShell(ports(() => lines({ done })), { command: 'x' }, 'c')).answer?.survivors).toBe(2);
		expect((await runFencedShell(ports(() => lines({ done: { exit_code: 0 } })), { command: 'x' }, 'c')).answer?.survivors).toBeUndefined();
		expect((await runFencedShell(ports(() => lines({ done: { exit_code: 0, nested: true } })), { command: 'x' }, 'c')).answer?.nested).toBe(true);
		expect((await runFencedShell(ports(() => lines({ done: { exit_code: 0 } })), { command: 'x' }, 'c')).answer?.nested).toBeUndefined();
		expect((await runFencedShell(ports(() => json(403, {})), { command: 'x' }, 'c')).status).toBe(403);
	});
});
