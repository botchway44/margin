/**
 * The control panel's data: each part of the app, whether it runs, and what can be done with it. In the desktop
 * app the work is done by the app itself (desktop/services/controller.js), so it works even when the chat store
 * or the model is down. In a plain browser only the sandbox can be controlled (through the store).
 */
import { STORE_URL } from './remote-db';

export type PartName = 'store' | 'model' | 'sandbox';
export type PartAction = 'start' | 'stop' | 'restart' | 'reset' | 'open-docker';

export interface PartState {
	running: boolean;
	detail?: string;
	actions: PartAction[];
}

export type SystemsState = Record<PartName, PartState> & { desktop: boolean };

const ACTIONS = new Set<string>(['start', 'stop', 'restart', 'reset', 'open-docker']);

function part(value: unknown): PartState {
	if (typeof value !== 'object' || value === null) return { actions: [], running: false };

	const running = 'running' in value && value.running === true;
	const detail = 'detail' in value && typeof value.detail === 'string' ? value.detail : undefined;
	const actions = 'actions' in value && Array.isArray(value.actions) ? value.actions.filter((a): a is PartAction => typeof a === 'string' && ACTIONS.has(a)) : [];

	return { actions, detail, running };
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

	if (desktop) {
		const result = await desktop.run('status');

		return { desktop: true, model: part(result.model), sandbox: part(result.sandbox), store: part(result.store) };
	}

	const [store, model] = await Promise.all([ok(`${STORE_URL}/health`), ok('/health')]);

	let sandbox: PartState = { actions: [], detail: 'needs the chat store', running: false };

	if (store) {
		try {
			const s: { dockerUp?: boolean; sandbox?: string | null } = await (await fetch(`${STORE_URL}/api/sandbox`)).json();

			sandbox = !s.dockerUp
				? { actions: [], detail: 'Docker is not running', running: false }
				: { actions: s.sandbox === 'running' ? ['stop', 'reset'] : ['start'], detail: s.sandbox ?? 'not created yet', running: s.sandbox === 'running' };
		} catch {
			sandbox = { actions: [], detail: 'not available', running: false };
		}
	}

	return { desktop: false, model: { actions: [], running: model }, sandbox, store: { actions: [], running: store } };
}

/** Do one action on one part; returns an error text, or null when it worked. */
export async function systemsAct(name: PartName | 'docker' | 'logs', action: PartAction | 'open'): Promise<string | null> {
	const desktop = typeof window !== 'undefined' ? window.desktop?.services : undefined;

	if (desktop) {
		const result = await desktop.run(action, { name });

		return result.ok === true ? null : String(result.error ?? 'it did not work');
	}

	if (name !== 'sandbox') return 'Use the desktop app to start or stop this.';

	const response = await fetch(`${STORE_URL}/api/sandbox/${action}`, { body: '{}', headers: { 'content-type': 'application/json' }, method: 'POST' });

	return response.ok ? null : `the store said ${response.status}`;
}
