/**
 * The background watcher (store/src/chatstore/launchagent.py): a login item that starts the chat store at login and again whenever
 * it stops. The Systems page shows whether it is on, and every time it restarted the store.
 */
import { STORE_URL } from './remote-db';
import { createUiToken, UI_TOKEN_HEADER } from '#lib/utils/ui-token.ts';

export type StartReason = 'first' | 'restarted-after-crash' | 'clean-restart' | 'login';

export interface WatcherEvent {
	/** seconds since 1970 */
	t: number;
	pid: number;
	build: string;
	reason: StartReason;
	previousExit: 'clean' | 'crash' | null;
}

export interface WatcherInfo {
	/** false on a computer that has no launchd (the card says so instead of offering buttons that cannot work) */
	supported: boolean;
	installed: boolean;
	running: boolean;
	logs: string;
	plist: string;
	label: string;
	restartCount: number;
	lastStart: WatcherEvent | null;
	events: WatcherEvent[];
}

const REASONS: readonly string[] = ['first', 'restarted-after-crash', 'clean-restart', 'login'];
const uiToken = createUiToken(STORE_URL);

function record(value: unknown): Record<string, unknown> | null {
	return typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : null;
}

function parseEvent(value: unknown): WatcherEvent | null {
	const e = record(value);

	if (!e || typeof e.t !== 'number' || typeof e.reason !== 'string' || !REASONS.includes(e.reason)) return null;

	const reason = REASONS.find((r): r is StartReason => r === e.reason);

	if (!reason) return null;

	return { build: typeof e.build === 'string' ? e.build : '', pid: typeof e.pid === 'number' ? e.pid : 0, previousExit: e.previousExit === 'clean' || e.previousExit === 'crash' ? e.previousExit : null, reason, t: e.t };
}

/** The store's reply as a WatcherInfo, or null when it is not the expected shape. */
export function parseWatcher(data: unknown): WatcherInfo | null {
	const d = record(data);

	if (!d || typeof d.installed !== 'boolean') return null;

	const events = Array.isArray(d.events) ? d.events.map(parseEvent).filter((e): e is WatcherEvent => e !== null) : [];

	return {
		events,
		installed: d.installed,
		label: typeof d.label === 'string' ? d.label : '',
		lastStart: parseEvent(d.lastStart),
		logs: typeof d.logs === 'string' ? d.logs : '',
		plist: typeof d.plist === 'string' ? d.plist : '',
		restartCount: typeof d.restartCount === 'number' ? d.restartCount : 0,
		running: d.running === true,
		supported: d.supported !== false
	};
}

export async function getWatcher(): Promise<WatcherInfo | null> {
	try {
		const response = await fetch(`${STORE_URL}/api/watcher`, { signal: AbortSignal.timeout(4000) });

		return response.ok ? parseWatcher(await response.json()) : null;
	} catch {
		return null;
	}
}

/** Turn the watcher on or off. Returns null when it worked, or the reason in plain words. */
export async function setWatcher(on: boolean): Promise<{ error: string | null; storeStops: boolean }> {
	try {
		const token = await uiToken.get();
		const response = await fetch(`${STORE_URL}/api/watcher/${on ? 'install' : 'remove'}`, { body: '{}', headers: { 'content-type': 'application/json', [UI_TOKEN_HEADER]: token }, method: 'POST', signal: AbortSignal.timeout(20_000) });
		const body = record(await response.json().catch(() => null));

		if (!response.ok) return { error: typeof body?.error === 'string' ? body.error : 'The store did not accept that. Try again.', storeStops: false };

		return { error: null, storeStops: body?.storeStops === true };
	} catch {
		uiToken.reset();

		return { error: 'Could not reach the store. If it just restarted, try again in a few seconds.', storeStops: false };
	}
}
