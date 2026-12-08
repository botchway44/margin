/**
 * Runs the Google tools and drives Settings > Connectors. Everything lives in the chat store (google.py); the sign-in
 * itself is done by the desktop app (desktop/google), never by this page. No token ever reaches this page.
 */
import { STORE_URL } from './remote-db';
import { logEvent } from './runlog';
import { createUiToken, UI_TOKEN_HEADER } from '#lib/utils/ui-token.ts';
import type { ToolExecutionResult } from '#lib/types/index.ts';
import {
	formatGoogleReply,
	toGoogleRequest,
	type GoogleAccountRow,
	type GoogleClientInfo,
	type GooglePermission,
	type GoogleToolName
} from '#lib/utils/google-tool.ts';
import { explainStoreError } from './store-stale';

const uiToken = createUiToken(STORE_URL);

/** Reads need no token; every POST (disconnect, tool, client, client/remove) carries the page token. */
async function ask(method: 'GET' | 'POST', path: string, body?: string, signal?: AbortSignal, retried = false): Promise<Record<string, unknown>> {
	const headers: Record<string, string> = {};

	if (body !== undefined) headers['content-type'] = 'application/json';

	if (method === 'POST') headers[UI_TOKEN_HEADER] = await uiToken.get(signal);

	const response = await fetch(`${STORE_URL}${path}`, { body, headers, method, signal });

	if (response.status === 403 && method === 'POST' && !retried) {
		uiToken.reset(); // the store may have been restarted: one fresh token, one more try

		return ask(method, path, body, signal, true);
	}

	const data: Record<string, unknown> = await response.json().catch(() => ({}));

	if (!response.ok) throw new Error(explainStoreError(response.status, String(data.error ?? `the chat store said ${response.status}`)));

	return data;
}

export async function executeGoogleTool(toolName: GoogleToolName, args: Record<string, unknown>, conversationId: string | null, signal?: AbortSignal): Promise<ToolExecutionResult> {
	const built = toGoogleRequest(toolName, args);

	if ('error' in built) return { content: built.error, isError: true };

	try {
		const reply = await ask('POST', '/api/google/tool', JSON.stringify(built.body), signal);

		logEvent('google.tool', conversationId, { action: toolName });

		return { content: formatGoogleReply(reply), isError: false };
	} catch (error) {
		if (error instanceof DOMException && error.name === 'AbortError') throw error;

		return { content: `Google error: ${error instanceof Error ? error.message : String(error)}`, isError: true };
	}
}

// ---- Settings > Connectors ----
export const listGoogleAccounts = async () => ((await ask('GET', '/api/google/accounts')).accounts ?? []) as GoogleAccountRow[];
export const getGoogleClient = async () => (await ask('GET', '/api/google/client')) as unknown as GoogleClientInfo;
/** The store checks the file (Desktop shape, Google's own addresses only) and says why when it refuses. */
export const uploadGoogleClient = async (fileText: string) => (await ask('POST', '/api/google/client', fileText)) as unknown as GoogleClientInfo;
export const removeGoogleClient = () => ask('POST', '/api/google/client/remove', '{}');
export const disconnectGoogle = (email: string) => ask('POST', '/api/google/disconnect', JSON.stringify({ email }));

/** The sign-in opens in the person's own browser, started by the desktop app. */
export async function connectGoogle(permissions: GooglePermission[], loginHint?: string): Promise<{ ok: boolean; error?: string; account?: { email: string; scopes: string[] } }> {
	const bridge = typeof window === 'undefined' ? undefined : window.desktop?.google;

	if (!bridge) return { error: 'Open Margin (the desktop app) to connect.', ok: false };

	// a plain copy of the list: a Svelte state proxy cannot cross the IPC
	return (await bridge.run('connect', { loginHint, scopes: [...permissions] })) as { ok: boolean; error?: string; account?: { email: string; scopes: string[] } };
}

// ---- the sign-in that is waiting for the browser (desktop/google/controller.js: pending, open, cancel) ----
const bridgeAsk = async (action: string, args?: Record<string, unknown>): Promise<Record<string, unknown>> => {
	const bridge = typeof window === 'undefined' ? undefined : window.desktop?.google;

	return bridge ? bridge.run(action, args) : { error: 'Open Margin (the desktop app) to connect.', ok: false };
};

/** The Google address the waiting sign-in sent the browser to; null when none is waiting. */
export async function pendingGoogleSignIn(): Promise<string | null> {
	const reply = await bridgeAsk('pending');

	return typeof reply.url === 'string' ? reply.url : null;
}

/** Opens the sign-in page again (the desktop app opens only the address that is pending). */
export async function openGoogleSignIn(url: string): Promise<boolean> {
	return (await bridgeAsk('open', { url })).ok === true;
}

export async function cancelGoogleSignIn(): Promise<void> {
	await bridgeAsk('cancel');
}
