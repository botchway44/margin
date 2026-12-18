import { checkToolCall, JUDGED_TOOLS } from '#lib/services/folder-guard.ts';
import { type GuardRequest, judgeToolCall } from '#lib/stores/agentic/guard-verdict.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * C-444 S2: a judged tool call never runs without a store verdict. The store is faked three ways (down, 404/500, too slow) and answers
 * three ways (allow, ask, blocked); the call runs with a folder open and with none. The real `checkToolCall` is used over a stubbed `fetch`,
 * so the whole page path from the request to the refusal is covered.
 */
const ATTACKS: { tool: string; args: Record<string, string> }[] = [
	{ args: { path: 'link-file' }, tool: 'read_file' },
	{ args: { path: 'link-dir/../.margin/chats.db' }, tool: 'read_file' },
	{ args: { path: '~/.MARGIN/chats.db' }, tool: 'read_file' },
	{ args: { path: '.', pattern: 'x' }, tool: 'grep_search' },
	{ args: { include: '*', path: '.' }, tool: 'file_glob_search' },
	{ args: { content: 'x', path: 'link-dir/../prefs.json' }, tool: 'write_file' },
	{ args: { new_string: 'b', old_string: 'a', path: 'link-file' }, tool: 'edit_file' },
	{ args: { path: 'link-file' }, tool: 'read_media' },
	{ args: { command: 'cat "$HOME"/.margin/chats.db' }, tool: 'exec_shell_command' }
];
const SILENT: Record<string, () => Promise<Response>> = {
	'404 (no guard here)': () => Promise.resolve(new Response('{}', { status: 404 })),
	'500': () => Promise.resolve(new Response('{}', { status: 500 })),
	'a body that is not a verdict': () =>
		Promise.resolve(new Response('{"nope":1}', { status: 200 })),
	'slower than the timeout': () => Promise.reject(new DOMException('slow', 'TimeoutError')),
	'store down': () => Promise.reject(new TypeError('Failed to fetch'))
};

function request(
	tool: string,
	args: Record<string, string>,
	folder: string | undefined,
	fake: () => Promise<Response>,
	scan: string[] = []
): GuardRequest {
	vi.stubGlobal('fetch', vi.fn(fake));

	return {
		ask: () => checkToolCall('c1', tool, args, folder, 'call-1'),
		confine: true,
		folder,
		judged: true,
		name: tool,
		scan: () => Promise.resolve(scan)
	};
}

afterEach(() => vi.unstubAllGlobals());

describe('no store verdict: every judged call is refused, with a folder open and with none', () => {
	for (const [why, fake] of Object.entries(SILENT)) {
		for (const folder of ['/proj', undefined]) {
			it(`${why}, ${folder ? 'a folder open' : 'no folder'}`, async () => {
				for (const { args, tool } of ATTACKS) {
					const out = await judgeToolCall(request(tool, args, folder, fake, []));

					expect(out.blocked, tool).toEqual([tool]);
					expect(out.reason, tool).toMatch(/could not be reached/i);
					expect(out.outside, tool).toBeNull();
				}
			});
		}
	}

	it('the page scan finding nothing is no verdict either (text can not follow a link)', async () => {
		const out = await judgeToolCall(
			request('read_file', { path: 'link-file' }, '/proj', SILENT['store down'], [])
		);

		expect(out.blocked).toEqual(['read_file']);
	});

	it('every tool the page sends to the store is in the judged list', () => {
		for (const { tool } of ATTACKS) expect(JUDGED_TOOLS).toContain(tool);
	});
});

describe('a store verdict is followed', () => {
	const answer = (body: object) => () =>
		Promise.resolve(
			new Response(
				JSON.stringify({
					blocked: [],
					canRemember: false,
					folderStatus: 'ok',
					paths: [],
					reason: '',
					...body
				}),
				{ status: 200 }
			)
		);

	it('blocked is refused, with a folder and with none', async () => {
		for (const folder of ['/proj', undefined]) {
			const out = await judgeToolCall(
				request(
					'read_file',
					{ path: 'link-file' },
					folder,
					answer({ blocked: ['/data/chats.db'], verdict: 'blocked' })
				)
			);

			expect(out.blocked).toEqual(['/data/chats.db']);
		}
	});

	it('allow runs (nothing blocked, no card), also with no folder open', async () => {
		for (const folder of ['/proj', undefined]) {
			const out = await judgeToolCall(
				request(
					'read_file',
					{ path: 'a.txt' },
					folder,
					answer({ folder: '/work', verdict: 'allow' })
				)
			);

			expect(out).toEqual({ blocked: [], folder: '/work', folderGone: null, outside: null, reason: '' });
		}
	});

	it('ask shows the card, naming the folder the store judged from when none was open', async () => {
		const out = await judgeToolCall(
			request(
				'read_file',
				{ path: '/etc/hosts' },
				undefined,
				answer({
					canRemember: true,
					folder: '/work',
					paths: [{ dir: '/etc', path: '/etc/hosts' }],
					verdict: 'ask'
				})
			)
		);

		expect(out.outside).toEqual({
			canRemember: true,
			dirs: ['/etc'],
			folder: '/work',
			paths: ['/etc/hosts']
		});
	});

	it('a folder that went away is told apart from a refusal', async () => {
		const out = await judgeToolCall(
			request(
				'read_file',
				{ path: 'a' },
				'/gone',
				answer({ folderStatus: 'missing', verdict: 'allow' })
			)
		);

		expect(out.folderGone).toEqual({ folder: '/gone', status: 'missing' });
	});
});

describe('the request to the store', () => {
	it('leaves the folder out when none is open, so the store names it', async () => {
		const fake = vi.fn((_url: string, _init: { body: string }) =>
			Promise.resolve(new Response('{}', { status: 500 }))
		);

		vi.stubGlobal('fetch', fake);
		await checkToolCall('c1', 'read_file', { path: 'a' }, undefined);
		await checkToolCall('c1', 'read_file', { path: 'a' }, '/proj');

		const bodies = fake.mock.calls.map((c) => JSON.parse(c[1].body));

		expect('folder' in bodies[0]).toBe(false);
		expect(bodies[1].folder).toBe('/proj');
	});

	it('a tool the store does not judge is not refused for silence', async () => {
		const out = await judgeToolCall({
			...request('get_datetime', {}, '/proj', SILENT['store down']),
			name: 'get_datetime'
		});

		expect(out.blocked).toEqual([]);
	});

	it('a tool the store does not judge falls back to the old scan when the store is silent', async () => {
		const out = await judgeToolCall({
			...request('get_datetime', {}, '/proj', SILENT['store down'], ['/etc']),
			name: 'get_datetime'
		});

		expect(out.outside?.paths).toEqual(['/etc']);
	});
});

describe('the page asks the store for every judged call', () => {
	it('guardCall has no early "clear" when no folder is open', () => {
		const source = readFileSync(
			join(import.meta.dirname, '../../src/lib/stores/agentic/index.svelte.ts'),
			'utf8'
		);
		const body = source.slice(
			source.indexOf('private async guardCall('),
			source.indexOf('private inferenceClient(')
		);

		expect(body).toMatch(/judgeToolCall\(/);
		expect(body).not.toMatch(/if \(!folder\) return/);
	});
});
