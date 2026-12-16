import { executeBrowserTool } from '#lib/services/browser.service.ts';
import { FALLBACK_WHY, fallbackNote, openFallbackBeforeAsk, openWithFallback } from '#lib/services/browser-fallback.ts';
import { SIGNED_IN_BLOCKED, SIGNED_IN_REJECTED } from '#lib/utils/signed-in-access.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Run = (action: string, request: Record<string, unknown>) => Promise<Record<string, unknown>>;

const SENTENCE = 'Your browser is not available here';

/** The hidden browser answers through fetch(/api/browser/run); every request is recorded. */
function background(reply: Record<string, unknown>) {
	const seen: Record<string, unknown>[] = [];

	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string, init: { body: string }) => {
			if (String(url).endsWith('/api/browser/run')) seen.push(JSON.parse(init.body)); // the run log also posts through fetch

			return new Response(JSON.stringify(reply), { status: 200 });
		})
	);

	return seen;
}

function bridge(run: Run) {
	vi.stubGlobal('window', { desktop: { browser: { run: vi.fn(run) } } });
}

const open = (where = 'app', url = 'https://example.com/') => executeBrowserTool('browser_open', { url, where }, 'c1', new AbortController().signal);

describe('where="app" with no visible browser', () => {
	beforeEach(() => background({ ok: true, tab: 3, title: 'Home', url: 'https://example.com/' }));
	afterEach(() => vi.unstubAllGlobals());

	it('no desktop bridge (a phone or a plain page): the background browser opens it, and the first line says so', async () => {
		vi.stubGlobal('window', {});
		const result = await open();

		expect(result.isError).toBe(false);
		expect(result.content.split('\n')[0]).toBe(`[Margin] ${SENTENCE} (${FALLBACK_WHY['no-bridge']}); I used the background browser, which is signed out. The tab is bg-3: browser_show and downloads do not work on it.`);
		expect(result.content).toContain('Opened tab bg-3');
	});

	it('the controller is not running (the bridge throws)', async () => {
		bridge(async () => {
			throw new Error('browser controller is not running');
		});
		const result = await open();

		expect(result.content.split('\n')[0]).toContain(`(${FALLBACK_WHY['not-running']})`);
		expect(result.isError).toBe(false);
	});

	it.each([
		['taken-over', 'The person has taken over this browser. Tell them what you need and wait until they hand it back.'],
		['tab-limit', '12 tabs are open: close some first']
	])('the desktop says %s: the background browser opens it', async (word, error) => {
		bridge(async () => ({ error, ok: false, unavailable: word }));
		const result = await open();

		expect(result.content.split('\n')[0]).toContain(`(${FALLBACK_WHY[word as keyof typeof FALLBACK_WHY]})`);
		expect(result.content).toContain('signed out');
	});

	it('the login-wall hint of the hidden browser comes right after the note', async () => {
		background({ ok: true, tab: 1, title: 'Sign in', url: 'https://example.com/login', wall: { why: 'password' } });
		vi.stubGlobal('window', {});
		const lines = (await open()).content.split('\n');

		expect(lines[0]).toContain(SENTENCE);
		expect(lines[1]).toContain('This page needs a login');
	});

	it('a Blocked decision hands in `blocked` and the visible browser is not even asked', async () => {
		const run = vi.fn(async () => ({ ok: true, tab: 1 }));

		vi.stubGlobal('window', { desktop: { browser: { run } } });
		const result = await executeBrowserTool('browser_open', { url: 'https://example.com/', where: 'app' }, 'c1', undefined, undefined, 'blocked');

		expect(run).not.toHaveBeenCalled();
		expect(result.content.split('\n')[0]).toContain(`(${FALLBACK_WHY.blocked})`);
	});
});

describe('where="app" with the visible browser there', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('opens in the visible browser, no note, the hidden one is never asked (also in a narrow window: it opens in its own window)', async () => {
		const seen = background({ ok: true, tab: 9 });

		vi.stubGlobal('innerWidth', 390);
		bridge(async () => ({ ok: true, tab: 2, title: 'T', url: 'https://example.com/' }));
		const result = await open();

		expect(seen).toEqual([]);
		expect(result.content).not.toContain(SENTENCE);
		expect(result.content).toContain('Opened tab app-2');
	});

	it.each([
		['a refused address', 'That address is private: the app browser opens public web addresses only.'],
		['a redirect to another site', 'The page went to evil.example, not the site you approved. It was closed and nothing was read.'],
		['a time-out', 'Navigation timeout of 30000 ms exceeded'],
		['a page error', 'net::ERR_NAME_NOT_RESOLVED']
	])('%s stays an error and never falls back', async (_name, error) => {
		const seen = background({ ok: true, tab: 9 });

		bridge(async () => ({ error, ok: false }));
		const result = await open();

		expect(seen).toEqual([]);
		expect(result.isError).toBe(true);
		expect(result.content).toContain(error);
		expect(result.content).not.toContain(SENTENCE);
	});

	it('does not fall back on a forged `unavailable` word on an ok reply, or an unknown word', async () => {
		const seen = background({ ok: true, tab: 9 });

		bridge(async () => ({ error: 'nope', ok: false, unavailable: 'whatever' }));
		expect((await open()).isError).toBe(true);
		bridge(async () => ({ ok: true, tab: 1, unavailable: 'tab-limit' }));
		expect((await open()).content).toContain('Opened tab app-1');
		expect(seen).toEqual([]);
	});

	it('a stopped turn is rethrown, never taken for a missing browser', async () => {
		const seen = background({ ok: true, tab: 9 });

		vi.stubGlobal('window', { desktop: { browser: { run: vi.fn(() => new Promise(() => {})) } } });
		const controller = new AbortController();
		const call = executeBrowserTool('browser_open', { url: 'https://example.com/', where: 'app' }, 'c1', controller.signal);

		setTimeout(() => controller.abort(), 20);
		await expect(call).rejects.toMatchObject({ name: 'AbortError' });
		expect(seen).toEqual([]);
	});

	it('another app call (browser_snapshot on app-1) is never moved to the background', async () => {
		const seen = background({ ok: true, tab: 9 });

		vi.stubGlobal('window', {});
		const result = await executeBrowserTool('browser_snapshot', { tab: 'app-1' }, 'c1', new AbortController().signal);

		expect(seen).toEqual([]);
		expect(result.isError).toBe(true);
	});
});

describe('never from the hidden browser to the visible one', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('a background open and its failure never reach the desktop', async () => {
		const run = vi.fn(async () => ({ ok: true, tab: 1 }));

		vi.stubGlobal('window', { desktop: { browser: { run } } });
		background({ error: 'blocked address', ok: false });
		const result = await open('background');

		expect(result.isError).toBe(true);
		expect(run).not.toHaveBeenCalled();
	});

	it('openWithFallback asks the hidden browser at most once and the visible one never after it', async () => {
		vi.stubGlobal('window', {});
		const app = vi.fn(async () => ({ ok: true }));
		const bg = vi.fn(async () => ({ error: 'x', ok: false }));
		const done = await openWithFallback({ app, background: bg });

		expect(done.why).toBe('no-bridge');
		expect(app).not.toHaveBeenCalled();
		expect(bg).toHaveBeenCalledTimes(1);
		vi.unstubAllGlobals();
	});
});

describe('what is known before the signed-in card', () => {
	afterEach(() => vi.unstubAllGlobals());

	const blocked = { action: 'refuse', message: SIGNED_IN_BLOCKED } as const;
	const withBridge = () => vi.stubGlobal('window', { desktop: { browser: { run: vi.fn() } } });

	it('a Blocked refusal of a where="app" browser_open is a fallback; nothing else with a bridge is', () => {
		withBridge();
		expect(openFallbackBeforeAsk('browser_open', { where: 'app' }, blocked)).toBe('blocked');
		expect(openFallbackBeforeAsk('browser_open', { where: 'background' }, blocked)).toBeNull();
		expect(openFallbackBeforeAsk('browser_snapshot', { tab: 'app-1' }, blocked)).toBeNull();
		expect(openFallbackBeforeAsk('browser_open', { where: 'app' }, { action: 'refuse', message: SIGNED_IN_REJECTED })).toBeNull();
		expect(openFallbackBeforeAsk('browser_open', { where: 'app' }, { action: 'ask' })).toBeNull();
		expect(openFallbackBeforeAsk('browser_open', { where: 'app' }, { action: 'run', by: 'setting' })).toBeNull();
		expect(openFallbackBeforeAsk('browser_open', null, blocked)).toBeNull();
	});

	it('with no desktop bridge a where="app" open is decided BEFORE the card, whatever the level says (no signed-in card, no signed-in permission saved from here)', () => {
		vi.stubGlobal('window', {});

		for (const decision of [{ action: 'ask' }, { action: 'run', by: 'setting' }, blocked] as const) expect(openFallbackBeforeAsk('browser_open', { where: 'app' }, decision)).toBe('no-bridge');

		expect(openFallbackBeforeAsk('browser_open', { where: 'background' }, { action: 'ask' })).toBeNull();
		expect(openFallbackBeforeAsk('browser_snapshot', { tab: 'app-1' }, { action: 'ask' })).toBeNull();
	});

	it('with a bridge, taken-over and the tab limit are not known in advance: the card stays', () => {
		withBridge();
		expect(openFallbackBeforeAsk('browser_open', { where: 'app' }, { action: 'ask' })).toBeNull();
	});
});

describe('a fallback that fails is still a fallback', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('the hidden browser refusing the page: the note comes first, the flag is set, so no signed-in approval line goes on it', async () => {
		background({ error: 'blocked: that is not a public web address', ok: false });
		vi.stubGlobal('window', {});
		const result = await open();

		expect(result.isError).toBe(true);
		expect(result.fallback).toBe(true);
		expect(result.content.split('\n')[0]).toContain(SENTENCE);
		expect(result.content).toContain('Browser error: blocked');
		expect(result.content).not.toMatch(/bg-N|The tab is/); // no tab was opened: no tab is named
	});

	it('the hidden browser being unreachable (a thrown error) is a fallback too', async () => {
		vi.stubGlobal('window', {});
		vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('store is down'); }));
		const result = await open();

		expect(result.isError).toBe(true);
		expect(result.fallback).toBe(true);
		expect(result.content.split('\n')[0]).toContain(SENTENCE);
	});

	it('a success carries the flag; a visible-browser result and a plain background open do not', async () => {
		background({ ok: true, tab: 3, url: 'https://example.com/' });
		vi.stubGlobal('window', {});
		expect((await open()).fallback).toBe(true);
		expect((await open('background')).fallback).toBeUndefined();
		bridge(async () => ({ ok: true, tab: 2, url: 'https://example.com/' }));
		expect((await open()).fallback).toBeUndefined();
	});

	it('an error from the visible browser (a real answer) has no flag and no note', async () => {
		background({ ok: true, tab: 3 });
		bridge(async () => ({ error: 'net::ERR_NAME_NOT_RESOLVED', ok: false }));
		const result = await open();

		expect(result.fallback).toBeUndefined();
		expect(result.content).not.toContain(SENTENCE);
	});
});

describe('the note', () => {
	it('has one fixed phrase per reason and no page words', () => {
		for (const why of Object.keys(FALLBACK_WHY) as (keyof typeof FALLBACK_WHY)[]) expect(fallbackNote(why, 4)).toMatch(/^\[Margin\] Your browser is not available here \([a-z0-9' -]+\); I used the background browser, which is signed out\. The tab is bg-4/);
	});
});
