// Streamed shell output (C-166 S9): with a chunk callback the service uses /api/shell/stream and reports the text as it arrives.
import { NEWER_SERVICE_TEXT, resetStoreStaleForTests } from '#lib/services/store-stale.ts';
import { ShellService } from '#lib/services/shell.service.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('svelte-sonner', () => ({ toast: { custom: vi.fn(() => 1), dismiss: vi.fn(), error: vi.fn(), info: vi.fn(), loading: vi.fn() } }));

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

	it('maps an error answer (no stream) like the plain route', async () => {
		respond = () => Response.json({ error: 'x' }, { status: 503 });

		const result = await ShellService.executeShell({ command: 'x' }, 'c', [], undefined, () => {});

		expect(result.isError).toBe(true);
		expect(result.content).toContain('not available on this machine');

		respond = () => Response.json({ error: 'the chat folder is gone' }, { status: 404 });
		expect((await ShellService.executeShell({ command: 'x' }, 'c', [], undefined, () => {})).content).toContain(
			'The command was not run.'
		);
	});

	it('says the background service is older when the store does not know the stream route (never a raw error, never a fallback to /run)', async () => {
		resetStoreStaleForTests();
		respond = () => Response.json({ error: 'unknown action: stream' }, { status: 404 });

		const result = await ShellService.executeShell({ command: 'x' }, 'c', [], undefined, () => {});

		expect(result.isError).toBe(true);
		expect(result.content).toContain(NEWER_SERVICE_TEXT);
		expect(result.content).toContain('The command was not run.');
		expect(result.content).not.toMatch(/unknown action/i);
		expect(calls.some((c) => c.url.endsWith('/api/shell/run'))).toBe(false);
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

describe('moving to the background and background starts', () => {
	it('tells the caller the job id from the first line, so the call can be moved', async () => {
		respond = () => ndjson([{ job: 5 }, { text: 'a' }, { done: DONE }]);

		const jobs: number[] = [];

		await ShellService.executeShell({ command: 'x' }, 'c', [], undefined, () => {}, (id) => jobs.push(id));
		expect(jobs).toEqual([5]);
	});

	it('a command moved to the background is a result, not an error, and says where it went', async () => {
		respond = () =>
			ndjson([
				{ job: 5 },
				{ text: 'up\n' },
				{ done: { detached: true, exit_code: null, fence_refused: false, job: 5, output: 'up\n', seconds: 3, timed_out: false } }
			]);

		const result = await ShellService.executeShell({ command: 'x' }, 'c', [], undefined, () => {}, () => {});

		expect(result.isError).toBe(false);
		expect(result.content).toMatch(/background/i);
		expect(result.content).toContain('up');
	});

	it('background: true starts it through the run route and reports the job', async () => {
		respond = (init) => {
			expect(JSON.parse(String(init.body))).toMatchObject({ background: true, command: 'serve' });

			return Response.json({ background: true, exit_code: null, job: 9, output: 'listening\n', running: true });
		};

		const result = await ShellService.executeShell({ background: true, command: 'serve' }, 'c', []);

		expect(calls.some((c) => c.url.endsWith('/api/shell/run'))).toBe(true);
		expect(result.isError).toBe(false);
		expect(result.content).toContain('listening');
		expect(result.content).toMatch(/background/i);
	});

	it('says plainly when too many commands are running', async () => {
		respond = () => Response.json({ error: 'Too many commands are running already. Stop one first.' }, { status: 429 });

		const result = await ShellService.executeShell({ background: true, command: 'serve' }, 'c', []);

		expect(result.isError).toBe(true);
		expect(result.content).toContain('Too many commands');
	});
});

describe('output the store left out (C-291)', () => {
	const run = async (lines: object[]) => {
		respond = () => ndjson(lines);
		const pieces: string[] = [];

		await ShellService.executeShell({ command: 'yes' }, 'conv-a', [], undefined, (piece) => pieces.push(piece));

		return pieces;
	};
	const NOTICE =
		'\n[... 500000 bytes of output not shown: the command printed faster than the page could read ...]\n';

	it('shows the notice for a gap line, in place, with its number', async () => {
		expect(await run([{ text: 'a\n' }, { gap: 500000 }, { text: 'b\n' }, { done: DONE }])).toEqual([
			'a\n',
			NOTICE,
			'b\n'
		]);
	});

	it('says "1 byte" for one', async () => {
		const pieces = await run([{ gap: 1 }, { done: DONE }]);

		expect(pieces[0]).toContain('[... 1 byte of output not shown');
	});

	it('does not treat a text line that looks like the notice as one: it is passed on as it is, once', async () => {
		const forged = { text: NOTICE.replace('500000', '999') };

		expect(await run([forged, { text: '{"gap": 7}\n' }, { done: DONE }])).toEqual([forged.text, '{"gap": 7}\n']);
	});

	it('ignores a gap that is not a positive whole number', async () => {
		expect(await run([{ gap: '5' }, { gap: -3 }, { gap: 2.5 }, { gap: 0 }, { done: DONE }])).toEqual([]);
	});
});
