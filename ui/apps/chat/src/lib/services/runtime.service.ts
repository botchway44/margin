/**
 * The container engine the sandbox and the hidden browser run in: what the store found, whether it passed the
 * isolation test, and the guided install of Margin's own. The store does the work (GET /api/runtime, POST
 * /api/runtime/<action>); this reads its replies into one checked shape and sends the person's choices.
 */
import { STORE_URL } from './remote-db';
import { createUiToken, UI_TOKEN_HEADER } from '#lib/utils/ui-token.ts';

export type RuntimeState = 'ready' | 'not-found' | 'starting' | 'failed-selftest' | 'installing' | 'needs-install';
export type RuntimeAction = 'install' | 'start' | 'stop' | 'check' | 'remove';

export interface RuntimeProgress {
	step: string;
	label: string;
	done: number;
	total: number;
	/** 0 to 1, or null when the size is not known (unpacking, starting) */
	fraction: number | null;
}

export interface RuntimeStatus {
	state: RuntimeState;
	engine: { name: string; kind: 'external' | 'managed'; path: string } | null;
	message: string;
	canInstall: boolean;
	managed: { installed: boolean; running: boolean };
	progress: RuntimeProgress | null;
	checks: { name: string; ok: boolean; note: string }[];
	estimate: { downloadMB: number; minutes: number; diskGB: number };
	/** engines that are installed but not running */
	found: string[];
	/** why the last install failed, in plain words */
	error: string | null;
}

const STATES = new Set<string>(['ready', 'not-found', 'starting', 'failed-selftest', 'installing', 'needs-install']);

const uiToken = createUiToken(STORE_URL);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function progress(v: unknown): RuntimeProgress | null {
	if (!isRecord(v) || typeof v.step !== 'string') return null;

	return { done: num(v.done) ?? 0, fraction: num(v.fraction), label: typeof v.label === 'string' ? v.label : '', step: v.step, total: num(v.total) ?? 0 };
}

/** The store's reply as a RuntimeStatus, or null when it is not the expected shape. */
export function parseRuntime(data: unknown): RuntimeStatus | null {
	if (!isRecord(data) || typeof data.state !== 'string' || !STATES.has(data.state)) return null;

	const { estimate, managed, engine } = data;

	if (!isRecord(estimate) || !isRecord(managed)) return null;

	const downloadMB = num(estimate.downloadMB);
	const minutes = num(estimate.minutes);
	const diskGB = num(estimate.diskGB);

	if (downloadMB === null || minutes === null || diskGB === null) return null;

	return {
		canInstall: data.canInstall === true,
		checks: Array.isArray(data.checks) ? data.checks.filter(isRecord).map((c) => ({ name: String(c.name ?? ''), note: String(c.note ?? ''), ok: c.ok === true })) : [],
		engine: isRecord(engine) && typeof engine.name === 'string' ? { kind: engine.kind === 'managed' ? 'managed' : 'external', name: engine.name, path: String(engine.path ?? '') } : null,
		error: typeof data.error === 'string' && data.error ? data.error : null,
		estimate: { diskGB, downloadMB, minutes },
		found: Array.isArray(data.found) ? data.found.filter((x): x is string => typeof x === 'string') : [],
		managed: { installed: managed.installed === true, running: managed.running === true },
		message: typeof data.message === 'string' ? data.message : '',
		progress: progress(data.progress),
		state: data.state as RuntimeState
	};
}

export async function getRuntime(signal?: AbortSignal): Promise<RuntimeStatus | null> {
	try {
		const response = await fetch(`${STORE_URL}/api/runtime`, { signal: signal ?? AbortSignal.timeout(15000) });

		return response.ok ? parseRuntime(await response.json()) : null;
	} catch {
		return null;
	}
}

/**
 * Do one thing. Install and remove carry the explicit yes (`confirm: true`): the store refuses them without it, so
 * the button is the person's consent. Throws the store's own plain sentence when it says no.
 */
export async function runtimeAct(action: RuntimeAction): Promise<RuntimeStatus | null> {
	const token = await uiToken.get();
	const consent = action === 'install' || action === 'remove';
	const response = await fetch(`${STORE_URL}/api/runtime/${action}`, {
		body: JSON.stringify(consent ? { confirm: true } : {}),
		headers: { 'content-type': 'application/json', [UI_TOKEN_HEADER]: token },
		method: 'POST'
	});
	const data: unknown = await response.json().catch(() => ({}));

	if (!response.ok) {
		if (response.status === 403) uiToken.reset();

		throw new Error(isRecord(data) && typeof data.error === 'string' ? data.error : 'The chat store could not do that. Try again.');
	}

	return parseRuntime(data);
}

/** What can be done with an engine that is already there. Only Margin's own can be stopped or removed. */
export function engineAction(status: RuntimeStatus): { canStop: boolean; canRemove: boolean } {
	return { canRemove: status.managed.installed, canStop: status.managed.installed && status.managed.running };
}
