import { describe, expect, it } from 'vitest';
import type { UpdateItem } from '#lib/services/updates.service.ts';
import type { JobRow } from '#lib/utils/schedule-tool.ts';
import type { SystemsState } from '#lib/services/systems.service.ts';
import type { TaskRow } from '#lib/utils/task-tool.ts';
import { briefLine, forYouItems, greetingFor, groupTopics, topicIcon, systemsHealth, topicsToCatchUp, updatedLabel } from '#lib/utils/home-brief.ts';

const task = (id: string, status: TaskRow['status'], extra: Partial<TaskRow> = {}): TaskRow => ({ createdBy: 'assistant', created: 1, details: '', id, job: null, log: [], note: 'n', status, title: `Task ${id}`, updated: 1, ...extra });
const job = (id: string, extra: Partial<JobRow & { pausedByFailure?: boolean }> = {}): JobRow & { pausedByFailure?: boolean } => ({ approved: true, enabled: true, id, lastAnswer: '', lastRun: null, lastStatus: null, name: `Job ${id}`, nextRun: null, prompt: 'Check the mail', runs: 0, schedule: 'every day', ...extra });
const update = (id: string, time: number, extra: Partial<UpdateItem> = {}): UpdateItem => ({ body: 'body', id, job: 'j-1', jobName: 'Email check', kind: 'report', read: false, time, title: 't', urgent: false, ...extra });

describe('greetingFor', () => {
	it('says a time of day and never a name', () => {
		expect(greetingFor(7)).toBe('Good morning');
		expect(greetingFor(13)).toBe('Good afternoon');
		expect(greetingFor(21)).toBe('Good evening');
		expect(greetingFor(2)).toBe('Good evening');
	});
});

describe('forYouItems', () => {
	it('lists reviews, inputs, approvals and failures, most urgent first, and nothing that is only on the list', () => {
		const items = forYouItems([task('a', 'review'), task('b', 'input'), task('c', 'todo'), task('d', 'done')], [job('j1', { approved: false }), job('j2', { pausedByFailure: true }), job('j3')]);

		expect(items.map((i) => i.id)).toEqual(['task-b', 'task-a', 'job-j1', 'job-j2']);
		expect(items.map((i) => i.chip)).toEqual(['Needs your input', 'Ready to review', 'Needs your approval', 'Failed 3 times']);
		expect(items.find((i) => i.id === 'job-j2')?.tone).toBe('bad');
	});

	it('tolerates a store that is down', () => {
		expect(forYouItems(null, null)).toEqual([]);
	});
});

describe('groupTopics', () => {
	it('makes one topic for each job, with the unread count, the newest text, unread topics first', () => {
		const topics = groupTopics([
			update('u1', 10, { job: 'j-1', jobName: 'Email check', read: true }),
			update('u2', 30, { job: 'j-2', jobName: 'Weather', body: 'Rain at 5' }),
			update('u3', 20, { job: 'j-2', jobName: 'Weather', body: 'Dry' }),
			update('u4', 40, { job: 'j-1', jobName: 'Email check', read: true })
		]);

		expect(topics.map((t) => [t.job, t.count, t.summary])).toEqual([['j-2', 2, 'Rain at 5'], ['j-1', 2, 'body']]);
		expect(topics[0].unread).toBe(2);
		expect(topics[1].unread).toBe(0);
		expect(topics[1].latest.id).toBe('u4');
	});

	it('picks the icon from the kind, a failure last', () => {
		expect(topicIcon('problem')).toBe('warning');
		expect(topicIcon('alert')).toBe('alert');
		expect(topicIcon('report')).toBe('report');
	});
});

describe('briefLine', () => {
	it('puts the live numbers in as emphasised words', () => {
		expect(briefLine(8, 4)).toEqual([{ text: 'You have ' }, { strong: true, text: '8 to-dos' }, { text: ' and ' }, { strong: true, text: '4 topics' }, { text: ' to catch up on.' }]);
		expect(briefLine(1, 1).map((p) => p.text).join('')).toBe('You have 1 to-do and 1 topic to catch up on.');
	});

	it('says what is true when one or both are zero', () => {
		expect(briefLine(0, 0).map((p) => p.text).join('')).toBe('You are all caught up.');
		expect(briefLine(2, 0).map((p) => p.text).join('')).toBe('You have 2 to-dos waiting.');
		expect(briefLine(0, 3).map((p) => p.text).join('')).toBe('You have 3 topics to catch up on.');
	});
});

describe('updatedLabel', () => {
	it('is plain about how old the data is', () => {
		const now = 1_000_000;

		expect(updatedLabel(now, now - 5_000)).toBe('Updated just now');
		expect(updatedLabel(now, now - 120_000)).toBe('Updated 2 minutes ago');
		expect(updatedLabel(now, now - 3_600_000 * 2)).toBe('Updated 2 hours ago');
		expect(updatedLabel(now, null)).toBe('Not updated yet');
	});
});

describe('topicsToCatchUp', () => {
	it('keeps only topics with something unread, and leaves out what the task list wrote about itself', () => {
		const topics = topicsToCatchUp([
			update('u1', 10, { job: 'j-1', read: true }),
			update('u2', 20, { job: 'j-2', jobName: 'Weather' }),
			update('u3', 30, { job: 'task', jobName: 'Tasks', title: 'Ready for your review: Draft reply' }),
			update('u4', 40, { job: 'task', jobName: 'Tasks', title: 'Needs your input: Which address?' })
		]);

		expect(topics.map((t) => t.job)).toEqual(['j-2']);
	});
});

describe('systemsHealth', () => {
	const part = (running: boolean, detail?: string) => ({ actions: [], detail, running });
	const state = (extra: Partial<SystemsState> = {}): SystemsState => ({ controlsMissing: false, desktop: true, model: part(true), sandbox: part(true), search: part(false), store: part(true), traces: part(false), ...extra });

	it('says nothing needs attention when the model and store run (traces and search being off is normal)', () => {
		expect(systemsHealth(state())).toEqual({ attention: [], parts: [{ label: 'Model running', ok: true }, { label: 'Store running', ok: true }] });
	});

	it('says in plain words what is stopped', () => {
		const health = systemsHealth(state({ model: part(false), store: part(false), controlsMissing: true, sandbox: part(false, 'Docker is not running') }));

		expect(health.parts.map((p) => p.ok)).toEqual([false, false, false]);
		expect(health.attention).toHaveLength(4);
		expect(health.attention[0]).toContain('model is stopped');
		expect(health.attention[3]).toContain('Docker is not running');
	});

	it('shows nothing while the status is unknown', () => {
		expect(systemsHealth(null)).toEqual({ attention: [], parts: [] });
	});
});
