/**
 * Settings > Tools > Search engine: which engine web_search uses, the person's own SearXNG address and a Brave API
 * key. The store keeps the key in the macOS Keychain and never sends it back: only whether one is saved.
 */
import { STORE_URL } from './remote-db';
import { systemsAct } from './systems.service';
import { createUiToken, UI_TOKEN_HEADER } from '#lib/utils/ui-token.ts';

export type SearchEngineName = 'local' | 'own' | 'brave' | 'duckduckgo';

export interface SearchConfig {
	engine: SearchEngineName;
	localRunning: boolean;
	own: string;
	braveConfigured: boolean;
}

const uiToken = createUiToken(STORE_URL);

const ENGINE_LINES: Record<SearchEngineName, string> = {
	brave: 'Brave',
	duckduckgo: 'DuckDuckGo (often blocked)',
	local: 'local search',
	own: 'your server'
};

/** "Using: local search": the one line that says which engine answers now. */
export function engineLine(engine: SearchEngineName): string {
	return `Using: ${ENGINE_LINES[engine]}`;
}

/** The store's reply as a SearchConfig, or null when it is not the expected shape. */
export function parseSearchConfig(data: unknown): SearchConfig | null {
	if (typeof data !== 'object' || data === null) return null;

	const { brave, engine, local, own } = data as Record<string, unknown>;

	if (typeof engine !== 'string' || !(engine in ENGINE_LINES)) return null;

	const flag = (v: unknown, key: string) => typeof v === 'object' && v !== null && (v as Record<string, unknown>)[key] === true;

	return { braveConfigured: flag(brave, 'configured'), engine: engine as SearchEngineName, localRunning: flag(local, 'running'), own: typeof own === 'string' ? own : '' };
}

/** An address the store would accept: http(s), a host, no user name or password. Returns an error text, or null. */
export function ownUrlError(value: string): string | null {
	const text = value.trim();

	if (!text) return null;

	try {
		const url = new URL(text);

		if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'The address must start with http:// or https://.';

		if (url.username || url.password) return 'Leave the user name and password out of the address.';

		return null;
	} catch {
		return 'That is not an address. Try http://localhost:8080.';
	}
}

async function ask(method: 'GET' | 'POST', body?: Record<string, unknown>, retried = false): Promise<SearchConfig> {
	const headers: Record<string, string> = {};

	if (body) {
		headers['content-type'] = 'application/json';
		headers[UI_TOKEN_HEADER] = await uiToken.get();
	}

	const response = await fetch(`${STORE_URL}/api/search/config`, { body: body ? JSON.stringify(body) : undefined, headers, method });

	if (response.status === 403 && body && !retried) {
		uiToken.reset(); // the store may have restarted: one fresh token, one more try

		return ask(method, body, true);
	}

	const data: unknown = await response.json().catch(() => null);

	if (!response.ok) throw new Error(String((data as Record<string, unknown> | null)?.error ?? `the chat store said ${response.status}`));

	const config = parseSearchConfig(data);

	if (!config) throw new Error('the chat store answered in a shape this page does not know');

	return config;
}

export const getSearchConfig = () => ask('GET');
export const saveOwnUrl = (ownUrl: string) => ask('POST', { ownUrl: ownUrl.trim() });
export const saveBraveKey = (braveKey: string) => ask('POST', { braveKey: braveKey.trim() });
export const removeBraveKey = () => ask('POST', { clearBrave: true });

/** The same action as Home > Systems > Web search; returns an error text or null. */
export const startLocalSearch = () => systemsAct('search', 'start');
