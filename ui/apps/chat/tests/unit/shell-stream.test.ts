// Streamed shell output (C-166 S9): with a chunk callback the service uses /api/shell/stream and reports the text as it arrives.
import { ShellService, shellFenceUnavailable } from '#lib/services/shell.service.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Call = { url: string; init: RequestInit };

let calls: Call[];
let respond: (init: RequestInit) => Response | Promise<Response>;

function ndjson(lines: object[], gate?: Promise<void>): Response {
	const encoder = new TextEncoder();

	return new Response(
		new ReadableStream({
			async start(controller) {
				for (const [index, line] of lines.entries()) {
					if (gate && index === 1) await gate;

					controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
				}

				controller.close();
			}
		}),
		{ headers: { 'content-type': 'application/x-ndjson' }, status: 200 }
	);
}

const DONE = { exit_code: 0, fence_refused: false, output: 'one\ntwo\n', seconds: 1, timed_out: false };

beforeEach(() => {
	calls = [];
	respond = () => ndjson([{ text: 'one\n' }, { text: 'two\n' }, { done: DONE }]);
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string, init: RequestInit = {}) => {
			calls.push({ init, url });

			if (url.endsWith('/api/ui-token')) return Response.json({ token: 'page-token' });

			return respond(init);
		})
	);
});
afterEach(() => vi.unstubAllGlobals());

const streamCall = () => calls.find((c) => c.url.endsWith('/api/shell/stream'));

describe('ShellService.executeShell with a chunk callback', () => {
	it('uses the stream route and calls back with each piece in order', async () => {
		const pieces: string[] = [];
		const result = await ShellService.executeShell({ command: 'x' }, 'conv-1', [], undefined, (t) =>
			pieces.push(t)
		);

		expect(streamCall()).toBeDefined();
		expect(calls.some((c) => c.url.endsWith('/api/shell/run'))).toBe(false);
		expect(pieces).toEqual(['one\n', 'two\n']);
		expect(result.isError).toBe(false);
		expect(result.content).toContain('one\ntwo');
		expect(result.content).toContain('exit code 0');
	});

	it('delivers the first piece while the command is still running', async () => {
		let release!: () => void;
		const gate = new Promise<void>((resolve) => (release = resolve));

		respond = () => ndjson([{ text: 'first\n' }, { done: { ...DONE, output: 'first\n' } }], gate);

		const pieces: string[] = [];
		const running = ShellService.executeShell({ command: 'x' }, 'c', [], undefined, (t) => pieces.push(t));

		await vi.waitFor(() => expect(pieces).toEqual(['first\n']));
		release();
		expect((await running).content).toContain('first');
	});

	it('keeps the same sentences for a timeout, a refusal and a failing exit code', async () => {
		respond = () =>
			ndjson([{ text: 'a' }, { done: { ...DONE, exit_code: 1, fence_refused: true, output: 'a', timed_out: true } }]);

		const result = await ShellService.executeShell({ command: 'x' }, 'c', [], undefined, () => {});

		expect(result.isError).toBe(true);
		expect(result.content).toContain('timed out');
		expect(result.content).toMatch(/fence refused/i);
	});

	it('maps an error answer (no stream) like the plain route, and a 503 marks the fence unavailable', async () => {
		respond = () => Response.json({ error: 'x' }, { status: 503 });

		const result = await ShellService.executeShell({ command: 'x' }, 'c', [], undefined, () => {});

		expect(result.isError).toBe(true);
		expect(result.content).toContain('not available on this machine');
		expect(shellFenceUnavailable()).toBe(true);

		respond = () => Response.json({ error: 'the chat folder is gone' }, { status: 404 });
		expect((await ShellService.executeShell({ command: 'x' }, 'c', [], undefined, () => {})).content).toContain(
			'The command was not run.'
		);
	});

	it('reports a stream that ends without a result as an error, never as success', async () => {
		respond = () => ndjson([{ text: 'half\n' }]);

		const result = await ShellService.executeShell({ command: 'x' }, 'c', [], undefined, () => {});

		expect(result.isError).toBe(true);
		expect(result.content).toMatch(/stopped|ended/i);
	});

	it('rethrows an abort, so Stop ends the call (the store kills the command when the connection closes)', async () => {
		const controller = new AbortController();

		respond = (init) =>
			new Response(
				new ReadableStream({
					start(c) {
						init.signal?.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError')));
					}
				}),
				{ status: 200 }
			);

		const running = ShellService.executeShell({ command: 'x' }, 'c', [], controller.signal, () => {});

		await new Promise((r) => setTimeout(r, 20));
		controller.abort();
		await expect(running).rejects.toMatchObject({ name: 'AbortError' });
	});

	it('without a callback it still uses the plain route', async () => {
		respond = () => Response.json({ exit_code: 0, output: 'hi\n', timed_out: false });
		await ShellService.executeShell({ command: 'x' }, 'c', []);
		expect(calls.some((c) => c.url.endsWith('/api/shell/run'))).toBe(true);
	});
});
