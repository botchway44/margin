// The shell tool goes through the chat store's fence (POST /api/shell/run), never to llama-server.
import { shellFenceUnavailable, ShellService } from '#lib/services/shell.service.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Call = { url: string; init: RequestInit };

let calls: Call[];
let shell: { status: number; body: Record<string, unknown> };

function stubFetch() {
	calls = [];
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string, init: RequestInit = {}) => {
			calls.push({ init, url });

			if (url.endsWith('/api/ui-token')) return Response.json({ token: 'page-token' });

			if (init.signal?.aborted) throw new DOMException('aborted', 'AbortError');

			return Response.json(shell.body, { status: shell.status });
		})
	);
}

const shellCall = () => calls.find((c) => c.url.endsWith('/api/shell/run'))!;
const headerOf = (name: string) => new Headers(shellCall().init.headers).get(name);

beforeEach(() => {
	shell = {
		body: { exit_code: 0, fence_refused: false, output: 'hi\n', seconds: 0.1, timed_out: false },
		status: 200
	};
	stubFetch();
});
afterEach(() => vi.unstubAllGlobals());

describe('ShellService.executeShell', () => {
	it('sends the page token, the conversation and the body', async () => {
		await ShellService.executeShell({ command: 'echo hi', timeout: 30 }, 'conv-1', ['/a/b']);

		expect(headerOf('x-margin-ui')).toBe('page-token');
		expect(headerOf('x-conversation-id')).toBe('conv-1');
		expect(shellCall().init.method).toBe('POST');
		expect(JSON.parse(String(shellCall().init.body))).toEqual({
			command: 'echo hi',
			once: ['/a/b'],
			timeout: 30
		});
	});

	it('returns the output of a command that worked', async () => {
		const result = await ShellService.executeShell({ command: 'echo hi' }, 'conv-1', []);

		expect(result.isError).toBe(false);
		expect(result.content).toContain('hi');
	});

	it('tells the model the exit code when the command failed', async () => {
		shell.body = {
			exit_code: 2,
			fence_refused: false,
			output: 'boom',
			seconds: 1,
			timed_out: false
		};
		const result = await ShellService.executeShell({ command: 'false' }, 'conv-1', []);

		expect(result.isError).toBe(true);
		expect(result.content).toContain('boom');
		expect(result.content).toContain('exit code 2');
	});

	it('says plainly when the command timed out', async () => {
		shell.body = { exit_code: -9, fence_refused: false, output: '', seconds: 5, timed_out: true };
		const result = await ShellService.executeShell(
			{ command: 'sleep 99', timeout: 5 },
			'conv-1',
			[]
		);

		expect(result.isError).toBe(true);
		expect(result.content).toContain('timed out');
	});

	it('says plainly when the fence refused a write', async () => {
		shell.body = {
			exit_code: 1,
			fence_refused: true,
			output: 'Operation not permitted',
			seconds: 0.1,
			timed_out: false
		};
		const result = await ShellService.executeShell({ command: 'touch /x' }, 'conv-1', []);

		expect(result.isError).toBe(true);
		expect(result.content).toContain('Operation not permitted');
		expect(result.content).toMatch(/fence refused/i);
		expect(result.content).toContain('Do not try another way around it.');
		expect(result.content).toContain('Ask the person to attach the folder if it is needed.');
	});

	it('names the first refused path when the output has one', async () => {
		shell.body = {
			exit_code: 1,
			fence_refused: true,
			output: 'touch: /Users/me/site/x.txt: Operation not permitted',
			seconds: 0.1,
			timed_out: false
		};
		const result = await ShellService.executeShell({ command: 'touch x' }, 'conv-1', []);

		expect(result.content).toContain("outside this chat's folders: /Users/me/site/x.txt)");
	});

	it.each([
		[403, { error: 'that folder is private' }, 'that folder is private'],
		[400, { error: 'the command is empty' }, 'the command is empty'],
		[404, { error: 'the chat folder is gone' }, 'the chat folder is gone'],
		[413, { error: 'too big' }, 'too long'],
		[503, { error: 'x' }, 'not available on this machine']
	])(
		'answers %i with a plain error and says the command did not run',
		async (status, body, words) => {
			shell = { body, status };
			const result = await ShellService.executeShell({ command: 'ls' }, 'conv-1', []);

			expect(result.isError).toBe(true);
			expect(result.content).toContain(words);
			expect(result.content).toMatch(/not run/i);
		}
	);

	it('does not read a 403 as success', async () => {
		shell = { body: { error: 'no', exit_code: 0, output: 'secret' }, status: 403 };
		const result = await ShellService.executeShell({ command: 'cat x' }, 'conv-1', []);

		expect(result.isError).toBe(true);
		expect(result.content).not.toContain('secret');
	});

	it('hands the abort signal to the request and rejects when aborted', async () => {
		const controller = new AbortController();

		controller.abort();
		await expect(
			ShellService.executeShell({ command: 'ls' }, 'conv-1', [], controller.signal)
		).rejects.toThrow();
	});

	it('passes the signal to fetch', async () => {
		const controller = new AbortController();

		await ShellService.executeShell({ command: 'ls' }, 'conv-1', [], controller.signal);

		expect(shellCall().init.signal).toBe(controller.signal);
	});

	it('says the store could not be reached, and the command did not run', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) => {
				if (url.endsWith('/api/ui-token')) return Response.json({ token: 't' });

				throw new TypeError('network down');
			})
		);
		const result = await ShellService.executeShell({ command: 'ls' }, 'conv-1', []);

		expect(result.isError).toBe(true);
		expect(result.content).toMatch(/not run/i);
	});

	it('asks the store for a new page token after a 403 (the store may have restarted)', async () => {
		await ShellService.executeShell({ command: 'ls' }, 'conv-1', []);
		shell = { body: { error: 'old token' }, status: 403 };
		await ShellService.executeShell({ command: 'ls' }, 'conv-1', []);
		shell = { body: { exit_code: 0, output: '' }, status: 200 };
		calls.length = 0;
		await ShellService.executeShell({ command: 'ls' }, 'conv-1', []);

		expect(calls.filter((c) => c.url.endsWith('/api/ui-token'))).toHaveLength(1);
	});

	it.each([
		[30.7, 31],
		[0, undefined],
		[-5, undefined],
		[Number.NaN, undefined],
		[Number.POSITIVE_INFINITY, undefined]
	])('sends timeout %s as %s (a whole number of seconds or none)', async (given, sent) => {
		await ShellService.executeShell({ command: 'ls', timeout: given }, 'conv-1', []);

		expect(JSON.parse(String(shellCall().init.body)).timeout).toBe(sent);
	});
});

describe('the fence state learned from the call', () => {
	it('a 503 marks the fence unavailable and a later 200 clears it', async () => {
		shell = { body: { error: 'x' }, status: 503 };
		await ShellService.executeShell({ command: 'ls' }, 'conv-1', []);
		expect(shellFenceUnavailable()).toBe(true);

		shell = { body: { exit_code: 0, output: '', timed_out: false }, status: 200 };
		await ShellService.executeShell({ command: 'ls' }, 'conv-1', []);
		expect(shellFenceUnavailable()).toBe(false);
	});
});
