import { engineLine, getSearchConfig, ownUrlError, parseSearchConfig, removeBraveKey, saveBraveKey, saveOwnUrl } from '#lib/services/search.service.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => vi.unstubAllGlobals());

const reply = { brave: { configured: false }, engine: 'duckduckgo', local: { running: false }, own: '' };

function fakeStore() {
	const calls: { body?: string; headers: Record<string, string>; method: string; url: string }[] = [];

	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string, init?: { body?: string; headers?: Record<string, string>; method?: string }) => {
			if (url.endsWith('/api/ui-token')) return Response.json({ token: 'page-token' });

			calls.push({ body: init?.body, headers: init?.headers ?? {}, method: init?.method ?? 'GET', url: url.replace(/^.*\/api/, '/api') });

			return Response.json({ ...reply, brave: { configured: true } });
		})
	);

	return calls;
}

describe('search engine settings', () => {
	it('says plainly which engine is used', () => {
		expect(engineLine('local')).toBe('Using: local search');
		expect(engineLine('own')).toBe('Using: your server');
		expect(engineLine('brave')).toBe('Using: Brave');
		expect(engineLine('duckduckgo')).toBe('Using: DuckDuckGo (often blocked)');
	});

	it('reads the store reply and refuses a shape it does not know', () => {
		expect(parseSearchConfig({ brave: { configured: true }, engine: 'brave', local: { running: true }, own: 'http://a' })).toEqual({ braveConfigured: true, engine: 'brave', localRunning: true, own: 'http://a' });
		expect(parseSearchConfig({ engine: 'google' })).toBeNull();
		expect(parseSearchConfig(null)).toBeNull();
	});

	it('checks the own address like the store does', () => {
		expect(ownUrlError('')).toBeNull();
		expect(ownUrlError('http://192.168.1.5:8080')).toBeNull();
		expect(ownUrlError('file:///etc/passwd')).toMatch(/http/);
		expect(ownUrlError('http://u:p@host')).toMatch(/user name/);
		expect(ownUrlError('nonsense')).toMatch(/not an address/);
	});

	it('a read needs no token; every save sends the page token, and the key never comes back', async () => {
		const calls = fakeStore();

		await getSearchConfig();
		await saveOwnUrl(' http://localhost:8080 ');
		const saved = await saveBraveKey(' BSAfake1234 ');
		await removeBraveKey();

		expect(calls[0]).toMatchObject({ method: 'GET', url: '/api/search/config' });
		expect(calls[0].headers['x-margin-ui']).toBeUndefined();
		expect(calls.slice(1).every((c) => c.method === 'POST' && c.headers['x-margin-ui'] === 'page-token')).toBe(true);
		expect(JSON.parse(calls[1].body ?? '{}')).toEqual({ ownUrl: 'http://localhost:8080' });
		expect(JSON.parse(calls[2].body ?? '{}')).toEqual({ braveKey: 'BSAfake1234' });
		expect(JSON.parse(calls[3].body ?? '{}')).toEqual({ clearBrave: true });
		expect(JSON.stringify(saved)).not.toContain('BSAfake');
		expect(saved.braveConfigured).toBe(true);
	});
});
