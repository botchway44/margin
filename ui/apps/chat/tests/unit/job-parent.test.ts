import { describe, expect, it } from 'vitest';
import { withLearningNotes } from '#lib/services/chat.service.ts';
import { MessageRole } from '#lib/enums/index.ts';
import type { ApiChatMessageData } from '#lib/types/index.ts';
import { formatScheduleReply, madeIn, RUN_JOB_BLOCK_START, toScheduleRequest, type JobRow } from '../../src/lib/utils/schedule-tool';
import { jobsKeptText } from '../../src/lib/utils/jobs-kept';

const job = (id: string, parent: string | null, parentTitle: string | null = null): JobRow =>
	({ approved: true, enabled: true, id, lastAnswer: '', lastRun: null, lastStatus: null, name: id, nextRun: null, parent, parentTitle, prompt: 'p', runs: 0, schedule: 'every 1h' }) as JobRow;

describe('a job knows the chat that made it', () => {
	it('schedule_create sends the chat it is called from as `parent`, and nothing when there is none', () => {
		expect(toScheduleRequest('schedule_create', { prompt: 'p', schedule: 'every 1h' }, 'chat-a')).toMatchObject({ body: { parent: 'chat-a' } });
		expect(toScheduleRequest('schedule_create', { prompt: 'p', schedule: 'every 1h' }, null)).toMatchObject({ body: { parent: undefined } });
	});

	it('the model cannot choose the parent itself', () => {
		expect(toScheduleRequest('schedule_create', { parent: 'someone-else', prompt: 'p', schedule: 'every 1h' }, 'chat-a')).toMatchObject({ body: { parent: 'chat-a' } });
		expect(toScheduleRequest('schedule_create', { parent: 'someone-else', prompt: 'p', schedule: 'every 1h' })).toMatchObject({ body: { parent: undefined } });
	});

	it('schedule_list puts this chat\'s jobs first and marks them fromThisChat', () => {
		const text = formatScheduleReply('schedule_list', { jobs: [job('j-1', 'chat-b', 'Other'), job('j-2', 'chat-a', 'Mine'), job('j-3', null)] }, [], 'chat-a');
		const lines = text.split('\n').filter((l) => l.startsWith('j-'));

		expect(lines.map((l) => l.slice(0, 3))).toEqual(['j-2', 'j-1', 'j-3']);
		expect(lines[0]).toContain('fromThisChat: true');
		expect(lines[1]).not.toContain('fromThisChat');
		expect(lines[1]).toContain('"Other"');
	});

	it('says where a job came from in words', () => {
		expect(madeIn(job('j', null))).toBe('');
		expect(madeIn(job('j', 'c', 'Spanish'), 'c')).toBe('made in this chat');
		expect(madeIn(job('j', 'c', 'Spanish'))).toContain('Spanish');
		expect(madeIn(job('j', 'c', null))).toBe('made in a chat that was deleted');
	});

	it('a delete confirmation says the jobs are kept, and says nothing when there are none', () => {
		expect(jobsKeptText(0, 1)).toBe('');
		expect(jobsKeptText(1, 1)).toContain('1 scheduled job made in this chat will be kept');
		expect(jobsKeptText(3, 2)).toContain('3 scheduled jobs made in these chats will be kept');
		expect(jobsKeptText(1, 1)).toContain('stay in Scheduled tasks, no longer linked to this chat');
		expect(jobsKeptText(1, 1)).not.toContain('chat deleted');
	});
});

describe('the job block in a run chat\'s request', () => {
	const block = `${RUN_JOB_BLOCK_START} The job is j-1, "Daily words", made in the chat "Spanish" (id c1).\nWhat the job was told to do:\nTeach me five words`;
	const run = [{ content: block, role: MessageRole.SYSTEM }, { content: 'why did you pick those?', role: MessageRole.USER }] as ApiChatMessageData[];
	const ordinary = [{ content: 'hello', role: MessageRole.USER }] as ApiChatMessageData[];

	it('reaches the model in a run chat', () => {
		const out = String(withLearningNotes(run, '', '', '')[0].content);

		expect(out).toContain('j-1');
		expect(out).toContain('Spanish');
		expect(out).toContain('Teach me five words');
	});

	it('is never in an ordinary chat', () => {
		expect(JSON.stringify(withLearningNotes(ordinary, '', '', ''))).not.toContain(RUN_JOB_BLOCK_START);
	});
});
