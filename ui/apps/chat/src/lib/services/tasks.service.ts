/** Runs the task tools and drives the task parts of the Home page. Everything lives in the chat store (tasks.py). */
import { signalFor } from '#lib/utils/store-timeout.ts';
import { approveJob, runJob } from './schedule.service';
import { STORE_URL } from './remote-db';
import { logEvent } from './runlog';
import type { ToolExecutionResult } from '#lib/types/index.ts';
import { formatTaskReply, toTaskRequest, type TaskRow, type TaskToolName } from '#lib/utils/task-tool.ts';
import { explainStoreError } from './store-stale';

async function ask(method: 'GET' | 'POST', path: string, body?: object, signal?: AbortSignal): Promise<Record<string, unknown>> {
	const response = await fetch(`${STORE_URL}${path}`, {
		body: body ? JSON.stringify(body) : undefined,
		headers: body ? { 'content-type': 'application/json' } : undefined,
		method,
		signal: signalFor(method, signal)
	});
	const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;

	if (!response.ok) throw new Error(explainStoreError(response.status, String(data.error ?? `the chat store said ${response.status}`)));

	return data;
}

export async function executeTaskTool(toolName: TaskToolName, args: Record<string, unknown>, conversationId: string | null, signal?: AbortSignal): Promise<ToolExecutionResult> {
	const built = toTaskRequest(toolName, args);

	if ('error' in built) return { content: built.error, isError: true };

	try {
		const reply = await ask(built.method, built.path, built.body, signal);

		logEvent('task.tool', conversationId, { action: toolName });

		return { content: formatTaskReply(toolName, reply), isError: false };
	} catch (error) {
		if (error instanceof DOMException && error.name === 'AbortError') throw error;

		return { content: `Task error: ${error instanceof Error ? error.message : String(error)}`, isError: true };
	}
}

// ---- the Home page: these act as the PERSON ----
export const listTasks = async () => ((await ask('GET', '/api/tasks')).tasks ?? []) as TaskRow[];
export const addTask = (title: string, details = '') => ask('POST', '/api/tasks/create', { details, title, who: 'person' });
export const setTask = (id: string, change: { status?: string; comment?: string; title?: string; details?: string }) => ask('POST', '/api/tasks/update', { id, who: 'person', ...change });
/** The person's answer to a task that needs their input: it is kept on the task, and the task goes back to the assistant's list. */
export const answerTask = (id: string, answer: string) => setTask(id, { comment: answer.trim(), status: 'todo' });
/** A task opened as a chat (made once by the store): the conversation id. */
export async function openTaskChat(id: string): Promise<string> {
	const reply = await ask('POST', '/api/tasks/chat', { id });

	if (typeof reply.conversationId !== 'string') throw new Error('The chat store did not return the task as a chat.');

	return reply.conversationId;
}
export const removeTask = (id: string) => ask('POST', '/api/tasks/delete', { id, who: 'person' });

/**
 * Have a task done in the background: the store makes a one-time job for it, the desktop app shows the person the native
 * approval dialog (the same one as for any job), and only then does it run. Not approved: the task goes back to to-do.
 */
export async function doInBackground(id: string): Promise<{ ok: boolean; message: string }> {
	const made = (await ask('POST', '/api/tasks/run', { id })) as { job: { id: string } };
	const approval = await approveJob(made.job.id);

	if (!approval.ok) {
		await ask('POST', '/api/tasks/cancel-run', { id });

		return { message: approval.cancelled ? 'Not started.' : (approval.error ?? 'Not started.'), ok: false };
	}

	await runJob(made.job.id);

	return { message: 'Started. It moves to "For you to review" when it finishes.', ok: true };
}
