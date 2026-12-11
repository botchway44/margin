import { allowFolder, folderProblemText, forgetWorkspace, parseGuardAnswer } from '#lib/services/folder-guard.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => vi.unstubAllGlobals());

describe('parseGuardAnswer', () => {
	it('reads the store verdict, the paths and whether "always allow" is offered', () => {
		const got = parseGuardAnswer({
			blocked: [],
			canRemember: true,
			folderStatus: 'ok',
			paths: [{ dir: '/Users/me/other', path: '/Users/me/other/s.txt' }],
			verdict: 'ask'
		});

		expect(got).toEqual({
			blocked: [],
			canRemember: true,
			folderStatus: 'ok',
			paths: [{ dir: '/Users/me/other', path: '/Users/me/other/s.txt' }],
			reason: '',
			verdict: 'ask'
		});
	});

	it('never trusts a malformed answer: no verdict means no answer, so the caller falls back to its own scan', () => {
		expect(parseGuardAnswer(null)).toBeNull();
		expect(parseGuardAnswer([])).toBeNull();
		expect(parseGuardAnswer({ verdict: 'maybe' })).toBeNull();
		expect(parseGuardAnswer({ paths: [] })).toBeNull();
	});

	it('drops bad paths and treats a missing "can remember" as no', () => {
		const got = parseGuardAnswer({ paths: [{ path: 5 }, { dir: '/a', path: '/a/b' }, 'x'], verdict: 'ask' });

		expect(got?.paths).toEqual([{ dir: '/a', path: '/a/b' }]);
		expect(got?.canRemember).toBe(false);
		expect(got?.folderStatus).toBe('ok');
	});

	it('keeps the reason a folder went away', () => {
		expect(parseGuardAnswer({ folderStatus: 'missing', verdict: 'allow' })?.folderStatus).toBe('missing');
		expect(parseGuardAnswer({ folderStatus: 'weird', verdict: 'allow' })?.folderStatus).toBe('ok');
	});
});

describe('folderProblemText', () => {
	it('says what is wrong in plain words and names the folder', () => {
		expect(folderProblemText('missing', '/x/proj')).toContain('/x/proj');
		expect(folderProblemText('missing', '/x/proj')).toMatch(/cannot find/);
		expect(folderProblemText('notfolder', '/x/proj')).toMatch(/a file now/);
		expect(folderProblemText('unreadable', '/x/proj')).toMatch(/not allowed/);
	});
});

describe('allowFolder', () => {
	it('tells the store which chat said "always allow", so the folder is attached to that chat\'s project', async () => {
		const fetchMock = vi.fn(async (url: string) => new Response(url.includes('/api/ui-token') ? '{"token":"page-token"}' : '{"ok":true}', { status: 200 }));

		vi.stubGlobal('fetch', fetchMock);

		expect(await allowFolder('/w/proj', '/w/docs', 'chat-1')).toBeNull();

		const [url, init] = fetchMock.mock.calls.find(([called]) => String(called).includes('/api/folderguard/allow')) as unknown as [string, { body: string; headers: Record<string, string> }];

		expect(init.headers['x-margin-ui']).toBe('page-token'); // only a click on the card, with the page token, may add a grant
		expect(JSON.parse(init.body)).toEqual({ convId: 'chat-1', dir: '/w/docs', folder: '/w/proj' });
	});

	it("passes on the store's reason when it refuses", async () => {
		vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.includes('/api/ui-token') ? new Response('{"token":"t"}', { status: 200 }) : new Response('{"error":"that is not a folder"}', { status: 400 }))));

		expect(await allowFolder('/w/proj', '/w/x', 'chat-1')).toBe('that is not a folder');
	});
});

describe('forgetWorkspace', () => {
	it('sends the page token on the store call that clears the opened folder (C-265 D)', async () => {
		const calls: { headers: Record<string, string>; url: string }[] = [];

		vi.stubGlobal('fetch', async (input: string, init?: { headers?: Record<string, string> }) => {
			const url = String(input);

			if (url.includes('/api/ui-token')) return new Response('{"token":"tok-1"}', { status: 200 });

			calls.push({ headers: init?.headers ?? {}, url });

			return new Response('{"path":null}', { status: 200 });
		});

		expect(await forgetWorkspace()).toBe(true);
		expect(calls).toHaveLength(1);
		expect(calls[0].url).toContain('/api/workspace');
		expect(calls[0].headers['x-margin-ui']).toMatch(/^(tok-1|page-token)$/); // kept for the page's life, so an earlier test's value may be the one sent
	});
});
