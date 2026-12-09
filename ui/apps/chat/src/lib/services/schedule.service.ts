/**
 * Runs the scheduling tools and drives the Scheduled tasks panel. Everything lives in the chat store (schedule.py):
 * this page only asks it. A failure comes back as a tool error the model can read, never as a crash.
 */
import { signalFor } from '#lib/utils/store-timeout.ts';
import { createUiToken, UI_TOKEN_HEADER } from '#lib/utils/ui-token.ts';
import { STORE_URL } from './remote-db';
import { logEvent } from './runlog';
import { connectorsStore } from '#lib/stores/connectors.svelte.ts';
import { toolsStore } from '#lib/stores/tools.svelte.ts';
import { scheduleAccessGuard } from '#lib/utils/connectors.ts';
import type { ToolExecutionResult } from '#lib/types/index.ts';
import {
	formatScheduleReply,
	scheduleErrorText,
	toScheduleRequest,
	type JobRow,
	type RunRow,
	type ScheduleToolName
} from '#lib/utils/schedule-tool.ts';
import type { Page } from '#lib/utils/infinite-list.svelte.ts';
import { describeError, StoreError, storeFetch } from './store-error';

const uiToken = createUiToken(STORE_URL);

async function ask(method: 'GET' | 'POST', path: string, body?: object, signal?: AbortSignal, extraHeaders?: Record<string, string>): Promise<Record<string, unknown>> {
	const response = await storeFetch(`${STORE_URL}${path}`, {
		body: body ? JSON.stringify(body) : undefined,
		headers: body ? { 'content-type': 'application/json', ...extraHeaders } : undefined,
		method,
		signal: signalFor(method, signal)
	});
	const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;

	if (!response.ok) throw new StoreError(response.status, String(data.error ?? `status ${response.status}`));

	return data;
}

export async function executeScheduleTool(
	toolName: ScheduleToolName,
	args: Record<string, unknown>,
	conversationId: string | null,
	signal?: AbortSignal
): Promise<ToolExecutionResult> {
	await Promise.all([toolsStore.refreshGoogleAccounts(), connectorsStore.refresh()]);

	const blocked = scheduleAccessGuard(toolName, args, connectorsStore.list);

	if (blocked) return { content: blocked, isError: true };

	const built = toScheduleRequest(toolName, args, conversationId);

	if ('error' in built) return { content: built.error, isError: true };

	try {
		const reply = await ask(built.method, built.path, built.body, signal);

		logEvent('schedule.tool', conversationId, { action: toolName });

		return { content: formatScheduleReply(toolName, reply, connectorsStore.list, conversationId), isError: false };
	} catch (error) {
		if (error instanceof DOMException && error.name === 'AbortError') throw error;

		return { content: scheduleErrorText(toolName, `Schedule error: ${describeError(error)}`), isError: true };
	}
}

// ---- the panel ----
export const listJobs = async () => ((await ask('GET', '/api/schedule')).jobs ?? []) as (JobRow & { lastRuns?: RunRow[] })[];
/** The jobs, and how many more could be restored from their folders (jobs.json lost; the store counts them only when the list is empty). */
export async function listJobsOrRecoverable(): Promise<{ jobs: (JobRow & { lastRuns?: RunRow[] })[]; recoverable: number }> {
	const answer = await ask('GET', '/api/schedule');

	return { jobs: (answer.jobs ?? []) as (JobRow & { lastRuns?: RunRow[] })[], recoverable: Number(answer.recoverable ?? 0) };
}

export interface RebuildOutcome {
	restored: { id: string; name: string; approved: boolean }[];
	skipped: { path: string; reason: string }[];
}

/** Put back the jobs that have a folder but no entry in the list. The store never overwrites a listed job and names what it skipped. */
export async function rebuildJobs(retried = false): Promise<RebuildOutcome> {
	let answer: Record<string, unknown>;

	try {
		answer = await ask('POST', '/api/schedule/rebuild', {}, undefined, { [UI_TOKEN_HEADER]: await uiToken.get() });
	} catch (error) {
		if (error instanceof StoreError && error.status === 403 && !retried) {
			uiToken.reset(); // the store may have been restarted: one fresh token, one more try

			return rebuildJobs(true);
		}

		throw error;
	}

	return { restored: (answer.restored ?? []) as RebuildOutcome['restored'], skipped: (answer.skipped ?? []) as RebuildOutcome['skipped'] };
}
/** The jobs one chat made (the store filters by the job's parent). */
export const jobsOfChat = async (chatId: string) => ((await ask('GET', `/api/schedule?parent=${encodeURIComponent(chatId)}`)).jobs ?? []) as JobRow[];
/** How many jobs the given chats made: a delete confirmation says they are kept. 0 when the store cannot be asked. */
export async function jobsMadeBy(chatIds: string[]): Promise<number> {
	const wanted = new Set(chatIds);

	try {
		return (await listJobs()).filter((job) => job.parent && wanted.has(job.parent)).length;
	} catch {
		return 0;
	}
}
export const jobRuns = async (id: string) => ((await ask('GET', `/api/schedule/runs?job=${encodeURIComponent(id)}&limit=10&full=1`)).runs ?? []) as RunRow[];
/** What the desktop app answers to an approval. keyChanged: this computer's approval key differs from the one the store knows, and `error` says so in plain words. */
export interface ApproveOutcome {
	ok: boolean;
	cancelled?: boolean;
	error?: string;
	keyChanged?: boolean;
	readFirst?: boolean;
}
/**
 * Approving is done by the desktop app, never here: it shows a native dialog with the job's real text and signs the
 * approval with a key that stays inside the app. The page only asks for it.
 */
export async function approveJob(id: string): Promise<ApproveOutcome> {
	const bridge = typeof window === 'undefined' ? undefined : window.desktop?.schedule;

	if (!bridge) return { error: 'Approving a job needs the desktop app: it asks you in a native macOS dialog.', ok: false };

	const reply = await bridge.run('approve', { id });

	return {
		cancelled: reply.cancelled === true,
		error: typeof reply.error === 'string' ? reply.error : undefined,
		keyChanged: reply.keyChanged === true,
		ok: reply.ok === true,
		readFirst: reply.readFirst === true
	};
}
export const setJobReport = (id: string, report: string) => ask('POST', '/api/schedule/update', { id, report });
/** Saves the person's edit: only the changed fields. The store answers with the job as it now is (approval voided when the fingerprint changed) or an error to show. */
export const updateJob = async (id: string, fields: object) => (await ask('POST', '/api/schedule/update', { id, ...fields })).job as JobRow;
export const runJob = (id: string) => ask('POST', '/api/schedule/run', { id });
export const stopJob = (id: string) => ask('POST', '/api/schedule/stop', { id });
export const deleteJob = (id: string) => ask('POST', '/api/schedule/delete', { id });
export const setJobEnabled = (id: string, enabled: boolean) => ask('POST', '/api/schedule/update', { enabled, id });
/** Every kept run of a job (the store keeps the latest 30), with the steps. */
export const allJobRuns = async (id: string) => ((await ask('GET', `/api/schedule/runs?job=${encodeURIComponent(id)}&limit=30&full=1`)).runs ?? []) as RunRow[];
/** Runs in one page of a job's history: older ones come with Load more. */
export const RUNS_PAGE_SIZE = 10;
/** One page of a job's run history, newest first (with the steps). `cursor` is the nextCursor of the page before. */
export async function jobRunsPage(id: string, cursor: string | null): Promise<Page<RunRow>> {
	const query = new URLSearchParams({ full: '1', job: id, limit: String(RUNS_PAGE_SIZE), paged: '1' });

	if (cursor) query.set('before', cursor);

	const reply = await ask('GET', `/api/schedule/runs?${query}`);

	return { hasMore: reply.hasMore === true, items: (reply.runs ?? []) as RunRow[], nextCursor: typeof reply.nextCursor === 'string' ? reply.nextCursor : null };
}
/** One job from the store, by id; null when it is gone. */
export async function getJob(id: string): Promise<(JobRow & { lastRuns?: RunRow[] }) | null> {
	return (await listJobs()).find((job) => job.id === id) ?? null;
}
/** Opens a run as a chat: the store makes the conversation once and hands back its id every time after. */
export async function openRunChat(job: string, run: string): Promise<string> {
	const reply = await ask('POST', '/api/schedule/run-chat', { job, run });

	if (typeof reply.conversationId !== 'string') throw new Error('The chat store did not return the run as a chat.');

	return reply.conversationId;
}
