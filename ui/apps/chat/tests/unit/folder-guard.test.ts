import { folderProblemText, parseGuardAnswer } from '#lib/services/folder-guard.ts';
import { describe, expect, it } from 'vitest';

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
