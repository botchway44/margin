// Background commands (C-166 S10): the page's task service talks to the chat store's /api/shell/jobs, scoped by the conversation header.
import { BackgroundTasksServerEvent, BackgroundTaskStatus } from '#lib/enums/index.ts';
import { BackgroundTasksService } from '#lib/services/background-tasks.service.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Call = { url: string; init: RequestInit };

let calls: Call[];
let answers: ((url: string, init: RequestInit) => Response)[];

const task = (id: number, extra: object = {}) => ({
	command: 'sleep 30',
	cwd: '/w',
	description: '',
	id,
	offset: 0,
	started_at: 1,
	status: 'running',
	...extra
});

beforeEach(() => {
	calls = [];
	answers = [];
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string, init: RequestInit = {}) => {
			calls.push({ init, url });

			if (url.endsWith('/api/ui-token')) return Response.json({ token: 'tok' });

			return (answers.shift() ?? (() => Response.json({ jobs: [] })))(url, init);
		})
	);
});
afterEach(() => vi.unstubAllGlobals());

const last = () => calls.filter((c) => !c.url.endsWith('/api/ui-token')).at(-1)!;
const header = (call: Call, name: string) => new Headers(call.init.headers).get(name);

describe('BackgroundTasksService against the store', () => {
	it('moves a running command to the background by its job id', async () => {
		answers.push(() => Response.json(task(7)));

		const result = await BackgroundTasksService.detach('conv-1', 7);

		expect(last().url).toContain('/api/shell/jobs/detach');
		expect(last().init.method).toBe('POST');
		expect(JSON.parse(String(last().init.body))).toEqual({ id: 7 });
		expect(header(last(), 'x-conversation-id')).toBe('conv-1');
		expect(header(last(), 'x-margin-ui')).toBe('tok');
		expect(result.id).toBe(7);
	});

	it('reads output by offset', async () => {
		answers.push(() => Response.json({ ...task(7), next: 3, output: 'up\n' }));

		const out = await BackgroundTasksService.output('conv-1', 7, 0);

		expect(last().url).toMatch(/\/api\/shell\/jobs\/output\?/);
		expect(last().url).toContain('id=7');
		expect(last().url).toContain('from=0');
		expect(out.output).toBe('up\n');
	});

	it('stops a task with DELETE', async () => {
		answers.push(() => Response.json(task(7, { status: 'stopped' })));
		await BackgroundTasksService.stop('conv-1', 7);
		expect(last().init.method).toBe('DELETE');
		expect(last().url).toContain('id=7');
		expect(header(last(), 'x-conversation-id')).toBe('conv-1');
	});

	it('turns the polled list into a snapshot, then started, output and exited events', async () => {
		answers.push(() => Response.json({ jobs: [task(1)] }));
		answers.push(() => Response.json({ jobs: [task(1, { offset: 5 }), task(2)] }));
		answers.push(() => Response.json({ jobs: [task(2)] }));

		const seen: { event: string; id?: number; status?: string }[] = [];
		const controller = new AbortController();

		for await (const event of BackgroundTasksService.events('conv-1', controller.signal, 5)) {
			seen.push({
				event: event.event,
				id: 'id' in event ? event.id : 'task' in event ? event.task.id : undefined,
				status: 'task' in event ? event.task.status : undefined
			});

			if (event.event === BackgroundTasksServerEvent.TASK_EXITED) controller.abort();
		}

		expect(seen[0].event).toBe(BackgroundTasksServerEvent.SNAPSHOT);
		expect(seen).toContainEqual({ event: BackgroundTasksServerEvent.TASK_OUTPUT, id: 1, status: undefined });
		expect(seen).toContainEqual({ event: BackgroundTasksServerEvent.TASK_STARTED, id: 2, status: BackgroundTaskStatus.RUNNING });
		expect(seen.at(-1)).toEqual({ event: BackgroundTasksServerEvent.TASK_EXITED, id: 1, status: BackgroundTaskStatus.EXITED });
	});

	it('shows a task the user stopped as stopped, and one that ended on its own as exited', async () => {
		answers.push(() => Response.json({ jobs: [task(1), task(2)] }));
		answers.push(() => Response.json(task(1, { status: 'stopped' })));
		answers.push(() => Response.json({ jobs: [] }));

		const exited: Record<number, string> = {};
		const controller = new AbortController();
		const events = BackgroundTasksService.events('conv-stop', controller.signal, 5);

		await events.next();
		await BackgroundTasksService.stop('conv-stop', 1);

		for await (const event of events) {
			if (event.event === BackgroundTasksServerEvent.TASK_EXITED) {
				exited[event.task.id] = event.task.status;
				if (Object.keys(exited).length === 2) controller.abort();
			}
		}

		expect(exited).toEqual({ 1: BackgroundTaskStatus.STOPPED, 2: BackgroundTaskStatus.EXITED });
	});
});
