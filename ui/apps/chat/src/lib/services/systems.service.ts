/**
 * The control panel's data: each part of the app, whether it runs, and what can be done with it. In the desktop
 * app the work is done by the app itself (desktop/services/controller.js), so it works even when the chat store
 * or the model is down. In a plain browser only the sandbox can be controlled (through the store).
 */
import type { WaitReport } from '#lib/utils/wait-probe.ts';
import { STORE_URL } from './remote-db';
import { describeError } from './store-error';
import { parseModelRetry } from '#lib/utils/model-health.ts';

export type PartName = 'store' | 'model' | 'sandbox' | 'traces' | 'search';
export type PartAction = 'start' | 'stop' | 'restart' | 'reset' | 'open-docker' | 'open';

export interface PartState {
	running: boolean;
	detail?: string;
	/** when it started running (epoch seconds), for the "Running since 12:04" tooltip */
	since?: number;
	/** where it can be opened (Phoenix) */
	url?: string;
	actions: PartAction[];
	/** the model only: what the store found by asking it a tiny question (the process answering is not enough), see utils/model-health.ts */
	health?: 'ok' | 'loading' | 'failing' | 'down';
	/** the model only: the server's own words when it is failing (for the run's chat and logs, never the main screen) */
	error?: string;
	/** the model only: the countdown while it fails, then "gave up" */
	retry?: ModelRetryState;
}

export type SystemsState = Record<PartName, PartState> & {
	desktop: boolean;
	/** the desktop app is open but its controls are not loaded yet (it was started before they existed): quit and reopen it */
	controlsMissing?: boolean;
};

/** The store's bounded re-checks of a failing model (store/src/chatstore/model_retry.py): `attempt` tries are done, the next is in `nextInSeconds`. */
export interface ModelRetryState {
	phase: 'idle' | 'retrying' | 'gave_up';
	attempt: number;
	of: number;
	nextInSeconds: number | null;
}

export interface ServerConfig {
	config: Record<string, string>;
	choices: Record<string, string[] | null>;
}

const ACTIONS = new Set<string>(['start', 'stop', 'restart', 'reset', 'open-docker', 'open']);

function part(value: unknown): PartState {
	if (typeof value !== 'object' || value === null) return { actions: [], running: false };

	const running = 'running' in value && value.running === true;
	const detail = 'detail' in value && typeof value.detail === 'string' ? value.detail : undefined;
	const actions = 'actions' in value && Array.isArray(value.actions) ? value.actions.filter((a): a is PartAction => typeof a === 'string' && ACTIONS.has(a)) : [];

	const url = 'url' in value && typeof value.url === 'string' ? value.url : undefined;

	const since = 'since' in value && typeof value.since === 'number' && value.since > 0 ? value.since : undefined;

	return { actions, detail, running, since, url };
}

type Health = NonNullable<PartState['health']>;

const isHealth = (value: string): value is Health => value === 'ok' || value === 'loading' || value === 'failing' || value === 'down';

/** The chat store's answer to "is the model really working?" (GET /api/model/health), or null when the store does not say. */
export async function getModelHealth(): Promise<{ state: Health; error: string; retry?: ModelRetryState } | null> {
	try {
		const response = await fetch(`${STORE_URL}/api/model/health`, { signal: AbortSignal.timeout(6000) });

		if (!response.ok) return null;

		const data: unknown = await response.json();

		if (typeof data !== 'object' || data === null || !('state' in data) || typeof data.state !== 'string' || !isHealth(data.state)) return null;

		return { error: 'error' in data && typeof data.error === 'string' ? data.error : '', retry: 'retry' in data ? parseModelRetry(data.retry) : undefined, state: data.state };
	} catch {
		return null;
	}
}

/** Tells the store a real chat request failed on the model's side, so every screen says so at once (best effort). */
export function reportModelFailure(error: string): void {
	fetch(`${STORE_URL}/api/model/health/report`, { body: JSON.stringify({ error, ok: false }), headers: { 'content-type': 'application/json' }, method: 'POST', signal: AbortSignal.timeout(3000) }).catch(() => undefined);
}

/** The model part with the store's health added: ONE merge for the desktop and the browser paths. */
function withHealth(model: PartState, health: Awaited<ReturnType<typeof getModelHealth>>): PartState {
	return health ? { ...model, error: health.error || undefined, health: health.state, retry: health.retry } : model;
}

async function ok(url: string): Promise<boolean> {
	try {
		return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok;
	} catch {
		return false;
	}
}

export async function systemsStatus(): Promise<SystemsState> {
	const desktop = typeof window !== 'undefined' ? window.desktop?.services : undefined;

	let controlsMissing = false;

	if (desktop) {
		try {
			const result = await desktop.run('status');

			if (result.ok === true) return { desktop: true, model: withHealth(part(result.model), await getModelHealth()), sandbox: part(result.sandbox), store: part(result.store), traces: part(result.traces), search: part(result.search) };
		} catch {
			// the page reloads the bridge, but the app's own side only updates when the app is reopened
		}
		controlsMissing = true;
	}

	const [store, model] = await Promise.all([ok(`${STORE_URL}/health`), ok('/health')]);

	let sandbox: PartState = { actions: [], detail: 'needs the chat store', running: false };

	if (store) {
		try {
			const s: { dockerUp?: boolean; sandbox?: string | null; since?: number | null } = await (await fetch(`${STORE_URL}/api/sandbox`)).json();

			sandbox = !s.dockerUp
				? { actions: [], detail: 'Docker is not running', running: false }
				: { actions: s.sandbox === 'running' ? ['stop', 'reset'] : ['start'], detail: s.sandbox ?? 'not created yet', running: s.sandbox === 'running', since: s.since ?? undefined };
		} catch {
			sandbox = { actions: [], detail: 'not available', running: false };
		}
	}

	return { controlsMissing, desktop: false, model: withHealth({ actions: [], running: model }, await getModelHealth()), sandbox, store: { actions: [], running: store }, traces: { actions: [], detail: 'Use the desktop app', running: false }, search: { actions: [], detail: 'Use the desktop app', running: false } };
}

/** Do one action on one part; returns an error text, or null when it worked. */
export async function systemsAct(name: PartName | 'docker' | 'logs', action: PartAction | 'open'): Promise<string | null> {
	const desktop = typeof window !== 'undefined' ? window.desktop?.services : undefined;

	if (desktop) {
		try {
			const result = await desktop.run(action, { name });

			return result.ok === true ? null : String(result.error ?? 'it did not work');
		} catch (error) {
			const text = describeError(error);

			return /No handler registered/i.test(text) ? 'The desktop app was opened before these controls existed: quit it (Cmd+Q) and open it again.' : text;
		}
	}

	if (name !== 'sandbox') return 'Use the desktop app to start or stop this.';

	const response = await fetch(`${STORE_URL}/api/sandbox/${action}`, { body: '{}', headers: { 'content-type': 'application/json' }, method: 'POST' });

	return response.ok ? null : `the store said ${response.status}`;
}

/** The chat model's settings (context window, KV cache, ...), kept by the desktop app in ~/.margin/server.env. */
export async function getServerConfig(): Promise<ServerConfig | null> {
	const desktop = typeof window !== 'undefined' ? window.desktop?.services : undefined;

	if (!desktop) return null;

	try {
		const result = await desktop.run('config-get');
		const config = result.config;
		const choices = result.choices;

		if (result.ok !== true || typeof config !== 'object' || config === null || typeof choices !== 'object' || choices === null) return null;

		return { choices: Object.fromEntries(Object.entries(choices).map(([k, v]) => [k, Array.isArray(v) ? v.map(String) : null])), config: Object.fromEntries(Object.entries(config).map(([k, v]) => [k, String(v)])) };
	} catch {
		return null;
	}
}

/** Save the settings; returns an error text or null. They apply when the model restarts. */
export async function setServerConfig(config: Record<string, string>): Promise<string | null> {
	const desktop = typeof window !== 'undefined' ? window.desktop?.services : undefined;

	if (!desktop) return 'Use the desktop app to change these.';

	try {
		// a plain copy: a page's reactive object cannot be sent to the app
		const result = await desktop.run('config-set', { config: Object.fromEntries(Object.entries(config).map(([k, v]) => [k, String(v)])) });

		return result.ok === true ? null : String(result.error ?? 'it was not saved');
	} catch (error) {
		return `It was not saved: ${describeError(error)}`;
	}
}

/** Tell the store how long one request took to its first visible word (Model activity): times and counts only, never any text. Never throws. */
export function reportWait(report: WaitReport): void {
	fetch(`${STORE_URL}/api/model/waits`, { body: JSON.stringify(report), headers: { 'content-type': 'application/json' }, method: 'POST', signal: AbortSignal.timeout(3000) }).catch(() => undefined);
}
