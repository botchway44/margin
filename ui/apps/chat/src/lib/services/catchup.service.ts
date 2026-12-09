/** 'Catch me up': the built-in scheduled task behind Home's topics (chat store, catchup.py). Home reads it and can run it now. */
import { STORE_URL } from './remote-db';

export interface CatchupSource {
	kind: 'update' | 'task' | 'run';
	id: string;
	/** for a run: the job it belongs to */
	job?: string;
}

export interface CatchupTopic {
	id: string;
	title: string;
	summary: string;
	source: CatchupSource;
	seen: boolean;
	created: number;
}

export type CatchupStatus = 'waiting' | 'paused' | 'running' | 'never' | 'ok' | 'failed';

export interface CatchupState {
	version: number;
	status: CatchupStatus;
	/** a plain reason, only when it failed or is paused */
	reason: string;
	/** it failed because of the chat model and the model answers again: Home offers "Try again" */
	retry?: boolean;
	/** when the last SUCCESSFUL run finished, in seconds; null when it never has */
	runAt: number | null;
	/** the run of the last try (its own chat explains a failure) */
	runId: string | null;
	todosAdded: number;
	topics: CatchupTopic[];
	jobId: string;
	approved: boolean;
	enabled: boolean;
	schedule: string;
	nextRun: number | null;
}

async function call(method: 'GET' | 'POST', path: string, body?: object): Promise<{ status: number; data: Record<string, unknown> }> {
	const response = await fetch(`${STORE_URL}${path}`, {
		body: body ? JSON.stringify(body) : undefined,
		headers: body ? { 'content-type': 'application/json' } : undefined,
		method,
		signal: AbortSignal.timeout(8000)
	});

	return { data: (await response.json().catch(() => ({}))) as Record<string, unknown>, status: response.status };
}

/** The state, or null when this store has no Catch me up (an older store): Home then falls back to what it always showed. */
export async function getCatchup(): Promise<CatchupState | null> {
	try {
		const { data, status } = await call('GET', '/api/catchup');

		return status === 200 ? (data as unknown as CatchupState) : null;
	} catch {
		return null;
	}
}

export type RunOutcome = { ok: true; state: CatchupState } | { ok: false; reason: string; waiting: boolean };

/** Runs it now. A refusal comes back as a plain reason, never a status code. */
export async function runCatchup(): Promise<RunOutcome> {
	try {
		const { data, status } = await call('POST', '/api/catchup/run', {});

		if (status === 200) return { ok: true, state: data as unknown as CatchupState };

		return { ok: false, reason: typeof data.error === 'string' ? data.error : 'It could not start.', waiting: data.status === 'waiting' };
	} catch {
		return { ok: false, reason: 'The chat store did not answer.', waiting: false };
	}
}

export async function markTopicSeen(id: string): Promise<void> {
	await call('POST', '/api/catchup/seen', { id }).catch(() => undefined);
}
