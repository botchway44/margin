import { describe, expect, it } from 'vitest';
import type { CatchupState, CatchupTopic } from '#lib/services/catchup.service.ts';
import type { UpdateItem } from '#lib/services/updates.service.ts';
import { topicViews } from '#lib/utils/home-brief.ts';

const update = (id: string, extra: Partial<UpdateItem> = {}): UpdateItem => ({ body: 'body', id, job: 'j-1', jobName: 'Email check', kind: 'report', read: false, time: 10, title: 't', urgent: false, ...extra });
const topic = (id: string, source: CatchupTopic['source']): CatchupTopic => ({ created: 1, id, seen: false, source, summary: `About ${id}`, title: `Topic ${id}` });
const catchup = (topics: CatchupTopic[]): CatchupState => ({ approved: true, enabled: true, jobId: 'j-ca7c4a00', nextRun: null, reason: '', runAt: 1000, runId: '1000000', schedule: 'every 2h', status: 'ok', todosAdded: 0, topics, version: 1 });

describe('topicViews leaves out what Needs you already shows (C-204)', () => {
	it('drops a catch-up topic whose source is an urgent update, open or handled, and keeps the rest', () => {
		const { views } = topicViews(catchup([topic('c-1', { id: 'u-urgent', kind: 'update' }), topic('c-2', { id: 'u-calm', kind: 'update' }), topic('c-3', { id: 'u-done', kind: 'update' })]), [update('u-urgent', { urgent: true }), update('u-calm'), update('u-done', { handled: 'done', urgent: true })]);

		expect(views.map((v) => v.key)).toEqual(['c-2']);
	});

	it('keeps a topic from a task or a run, whatever the updates say', () => {
		const { views } = topicViews(catchup([topic('c-1', { id: 'u-urgent', kind: 'task' })]), [update('u-urgent', { urgent: true })]);

		expect(views.map((v) => v.key)).toEqual(['c-1']);
	});

	it('before the first run, an urgent update is not an update-built card', () => {
		const { views } = topicViews(null, [update('u1', { job: 'j-1', urgent: true }), update('u2', { job: 'j-2', jobName: 'Weather' })]);

		expect(views.map((v) => v.title)).toEqual(['Weather']);
	});

	it('a failure marked urgent is not a Needs you item, so it stays a (red) card', () => {
		const { views } = topicViews(null, [update('u1', { kind: 'problem', urgent: true })]);

		expect(views).toHaveLength(1);
	});
});
