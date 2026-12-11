/**
 * BackgroundTasksService - The commands the chat store keeps running for a conversation (C-166 S10)
 *
 * A fenced command that outlives its call (the model asked for `background`, or the person moved it from its
 * row) belongs to the conversation that started it. Every route is scoped by the `x-conversation-id` header, so another
 * chat's task answers "not known". The store has no event stream: `events` polls the list and turns what changed
 * into the same events the task panel always read.
 *
 * No state: the tasks of the conversation the chat is on live in `backgroundTasksStore`.
 */

import { STORE_URL } from './remote-db';
import { BackgroundTasksServerEvent, BackgroundTaskStatus } from '#lib/enums/index.ts';
import { forgetShellToken, shellHeaders } from '#lib/services/shell.service.ts';
import type { BackgroundTask, BackgroundTaskOutput, BackgroundTasksEvent } from '#lib/types/index.ts';
import { sleep } from '#lib/utils/index.ts';

const JOBS = `${STORE_URL}/api/shell/jobs`;
const POLL_MS = 1500;

// tasks the user stopped (`conversation:id`): when one leaves the list it ended because of Stop, not on its own
const stoppedByUser = new Set<string>();

const stopKey = (conversationId: string, id: number) => `${conversationId}:${id}`;

type Listed = BackgroundTask & { offset: number };

async function call<T>(
	method: string,
	url: string,
	conversationId: string,
	body?: object,
	signal?: AbortSignal
): Promise<T> {
	const response = await fetch(url, {
		body: body ? JSON.stringify(body) : undefined,
		headers: await shellHeaders(conversationId, signal),
		method,
		signal
	});

	if (response.status === 403) forgetShellToken();

	const answer = await response.json().catch(() => ({}));

	if (!response.ok) {
		throw new Error(typeof answer.error === 'string' ? answer.error : `the chat store answered ${response.status}`);
	}

	return answer as T;
}

export class BackgroundTasksService {
	/** Move a running command to the background: its call returns at once, the command goes on */
	static detach(conversationId: string, jobId: number): Promise<BackgroundTask> {
		return call('POST', `${JOBS}/detach`, conversationId, { id: jobId });
	}

	/**
	 * The tasks of a conversation: a `snapshot` of them, then an event every time one starts, prints or ends,
	 * found by polling the list. Reading again after this generator returns or throws is the caller's.
	 */
	static async *events(
		conversationId: string,
		signal?: AbortSignal,
		pollMs = POLL_MS
	): AsyncGenerator<BackgroundTasksEvent> {
		let known: Map<number, Listed> | null = null;

		while (!signal?.aborted) {
			const { jobs } = await call<{ jobs: Listed[] }>('GET', JOBS, conversationId, undefined, signal);
			const now = new Map(jobs.map((job) => [job.id, job]));

			if (known === null) {
				yield { event: BackgroundTasksServerEvent.SNAPSHOT, tasks: jobs };
			} else {
				for (const job of jobs) {
					const before = known.get(job.id);

					if (!before) yield { event: BackgroundTasksServerEvent.TASK_STARTED, task: job };
					else if (job.offset !== before.offset) {
						yield { event: BackgroundTasksServerEvent.TASK_OUTPUT, id: job.id, offset: job.offset };
					}
				}

				for (const [id, job] of known) {
					if (!now.has(id)) {
						const key = stopKey(conversationId, id);
						const status = stoppedByUser.delete(key) ? BackgroundTaskStatus.STOPPED : BackgroundTaskStatus.EXITED;

						yield { event: BackgroundTasksServerEvent.TASK_EXITED, task: { ...job, status } };
					}
				}
			}

			known = now;
			await sleep(pollMs);
		}
	}

	/** What a task printed since `from`; `skipped` says how much the store had dropped by then */
	static output(
		conversationId: string,
		id: number,
		from: number,
		signal?: AbortSignal
	): Promise<BackgroundTaskOutput> {
		return call('GET', `${JOBS}/output?${new URLSearchParams({ from: String(from), id: String(id) })}`, conversationId, undefined, signal);
	}

	/** Stop a task, with everything it started */
	static async stop(conversationId: string, id: number): Promise<BackgroundTask> {
		const task = await call<BackgroundTask>('DELETE', `${JOBS}?${new URLSearchParams({ id: String(id) })}`, conversationId);

		stoppedByUser.add(stopKey(conversationId, id));

		return task;
	}
}
