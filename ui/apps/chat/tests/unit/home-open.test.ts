import type { CatchupTopic } from '#lib/services/catchup.service.ts';
import type { TaskRow } from '#lib/utils/task-tool.ts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ goto: vi.fn(), listTasks: vi.fn(), openTask: vi.fn() }));

vi.mock('#lib/services/router.service.ts', () => ({
	RouterService: { chat: (id: string) => `/chat/${id}` }
}));
vi.mock('#lib/services/catchup.service.ts', () => ({
	markTopicSeen: vi.fn(async () => undefined)
}));
vi.mock('#lib/services/schedule.service.ts', () => ({ openRunChat: vi.fn() }));
vi.mock('#lib/services/task-nav.ts', () => ({ openTask: mocks.openTask }));
vi.mock('#lib/services/tasks.service.ts', () => ({ listTasks: mocks.listTasks }));
vi.mock('#lib/services/update-nav.ts', () => ({ openUpdateTarget: vi.fn() }));
vi.mock('#lib/services/updates.service.ts', () => ({ markUpdatesRead: vi.fn() }));
vi.mock('#lib/stores/updates.svelte.ts', () => ({ updatesStore: { refresh: vi.fn() } }));
vi.mock('#lib/utils/navigation.ts', () => ({ goto: mocks.goto }));

import { openTopic } from '#lib/services/home-open.ts';

const row = (id: string, status: TaskRow['status']): TaskRow => ({
	created: 1,
	createdBy: 'assistant',
	details: '',
	id,
	job: null,
	log: [],
	note: 'n',
	status,
	title: id,
	updated: 1
});
const view = (taskId: string) => {
	const topic: CatchupTopic = {
		id: 'top',
		seen: false,
		source: { id: taskId, kind: 'task' },
		summary: 's',
		title: 't'
	} as CatchupTopic;

	return {
		bad: false,
		chip: 'New',
		icon: 'alert' as const,
		key: 'k',
		origin: { kind: 'catchup' as const, topic },
		summary: 's',
		title: 't'
	};
};

describe('openTopic citing a task Home no longer holds', () => {
	beforeEach(() => vi.clearAllMocks());

	it('opens a task that finished after catch-up ran', async () => {
		mocks.listTasks.mockResolvedValue([row('t-done', 'done')]);
		const say = vi.fn();

		await openTopic(
			{ refresh: async () => undefined, say, tasks: () => [], updates: () => [] },
			view('t-done')
		);

		expect(mocks.openTask).toHaveBeenCalledWith(expect.objectContaining({ id: 't-done' }));
		expect(say).not.toHaveBeenCalledWith(expect.stringContaining('gone'));
	});

	it('says gone only when the id does not exist', async () => {
		mocks.listTasks.mockResolvedValue([row('other', 'done')]);
		const say = vi.fn();

		await openTopic(
			{ refresh: async () => undefined, say, tasks: () => [], updates: () => [] },
			view('t-missing')
		);

		expect(mocks.openTask).not.toHaveBeenCalled();
		expect(say).toHaveBeenCalledWith(expect.stringContaining('gone'));
	});
});
