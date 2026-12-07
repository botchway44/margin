import { describe, expect, it } from 'vitest';
import { cookieCount, GOOGLE_NOTE, loginLine, parseLogins } from '#lib/utils/browser-logins.ts';

const NOW = Date.UTC(2026, 11, 6, 12, 0, 0);
const row = (site: string, cookies: number, newest: number) => ({ site, hosts: 1, cookies, newest });

describe('browser logins wording', () => {
	it('counts cookies in singular and plural', () => {
		expect(cookieCount(1)).toBe('1 cookie');
		expect(cookieCount(17)).toBe('17 cookies');
	});

	it('says how long ago when the time is in the past', () => {
		expect(loginLine(row('example.com', 3, NOW / 1000 - 2 * 3600), NOW)).toBe('3 cookies · last used 2 h ago');
	});

	it('says until when the newest cookie is still in the future, and nothing for session cookies', () => {
		expect(loginLine(row('example.com', 2, NOW / 1000 + 86400), NOW)).toMatch(/^2 cookies · stays signed in until /);
		expect(loginLine(row('example.com', 2, 0), NOW)).toBe('2 cookies');
	});

	it('marks Google as a full login, and only Google', () => {
		expect(loginLine(row('google.com', 1, 0), NOW)).toBe(`1 cookie · ${GOOGLE_NOTE}`);
		expect(loginLine(row('notgoogle.com', 1, 0), NOW)).not.toContain('full login');
	});

	it('reads the desktop reply and drops malformed rows', () => {
		expect(parseLogins({ ok: true, sites: [{ site: 'a.com', hosts: 1, cookies: 2, newest: 5 }, { site: 3 }, null] })).toEqual([{ site: 'a.com', hosts: 1, cookies: 2, newest: 5 }]);
		expect(parseLogins({ ok: false })).toEqual([]);
	});
});
