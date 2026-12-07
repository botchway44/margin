/**
 * The task tools: the model keeps a list of what it is doing for the person and hands work back for review
 * (store/src/chatstore/tasks.py). The person sees the list on the Home page in two parts: what the assistant is
 * working on, and what waits for the person to review. A task the model has put in review can only be closed,
 * sent back or deleted by the person.
 */
import { JsonSchemaType, ToolCallType } from '#lib/enums/index.ts';
import type { OpenAIToolDefinition } from '#lib/types/index.ts';

export const TASK_TOOLS = ['task_add', 'task_list', 'task_update', 'task_delete'] as const;

export type TaskToolName = (typeof TASK_TOOLS)[number];

export type TaskStatus = 'todo' | 'doing' | 'review' | 'input' | 'done';

export interface TaskRow {
	id: string;
	title: string;
	details: string;
	status: TaskStatus;
	note: string;
	created: number;
	updated: number;
	createdBy: 'assistant' | 'person';
	job: string | null;
	/** the scheduled job and run that made this task (hand_over); absent on older tasks */
	fromJob?: string | null;
	fromRun?: string | null;
	/** where the task came from, e.g. "email from a recruiter" */
	source?: string | null;
	log: { t: number; who: 'assistant' | 'person'; text: string }[];
}

export function toTaskRequest(
	tool: TaskToolName,
	args: Record<string, unknown>
): { method: 'GET' | 'POST'; path: string; body?: Record<string, unknown> } | { error: string } {
	const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
	const id = text(args.id);

	if (tool === 'task_list') return { method: 'GET', path: '/api/tasks' };

	if (tool === 'task_add') {
		const title = text(args.title);

		if (!title) return { error: 'task_add needs a title: what is to be done, in a few words.' };

		return { body: { details: text(args.details) ?? '', source: text(args.source), title }, method: 'POST', path: '/api/tasks/create' };
	}

	if (!id) return { error: `${tool} needs the task id (like t-1a2b3c4d). List the tasks with task_list.` };

	if (tool === 'task_delete') return { body: { id }, method: 'POST', path: '/api/tasks/delete' };

	const body: Record<string, unknown> = { id };

	for (const key of ['title', 'details', 'note'] as const) if (text(args[key])) body[key] = text(args[key]);

	if (text(args.status)) body.status = text(args.status);

	if (Object.keys(body).length === 1) return { error: 'task_update needs something to change: status, note, title or details.' };

	return { body, method: 'POST', path: '/api/tasks/update' };
}

export const STATUS_TEXT: Record<TaskStatus, string> = {
	doing: 'being worked on',
	done: 'done',
	input: 'WAITING FOR THE PERSON\'S INPUT (your question is the note)',
	review: 'WAITING FOR THE PERSON TO REVIEW',
	todo: 'to do'
};

export function formatTask(task: TaskRow): string {
	return [`${task.id} "${task.title}": ${STATUS_TEXT[task.status]}`, task.details ? `  details: ${task.details}` : '', task.note ? `  note: ${task.note}` : '', task.log.length > 1 ? `  last said: ${task.log[task.log.length - 1].who}: ${task.log[task.log.length - 1].text}` : '']
		.filter(Boolean)
		.join('\n');
}

export function formatTaskReply(tool: TaskToolName, reply: Record<string, unknown>): string {
	switch (tool) {
		case 'task_list': {
			const tasks = ((reply.tasks ?? []) as TaskRow[]).filter((t) => t.status !== 'done');

			return tasks.length ? tasks.map(formatTask).join('\n') : 'The task list is empty.';
		}
		case 'task_add':
			return `Added.\n${formatTask(reply.task as TaskRow)}`;
		case 'task_update': {
			const task = reply.task as TaskRow;

			return `Updated.\n${formatTask(task)}${task.status === 'review' ? '\nThe person has been told. Only they can close it or send it back.' : task.status === 'input' ? '\nThe person has been told. Wait for their answer (it comes back in the task\'s history, see task_list).' : ''}`;
		}
		default:
			return 'Deleted.';
	}
}

function tool(name: TaskToolName, description: string, properties: Record<string, object>, required: string[]): OpenAIToolDefinition {
	return {
		function: { description, name, parameters: { properties, required, type: JsonSchemaType.OBJECT } },
		type: ToolCallType.FUNCTION
	} as OpenAIToolDefinition;
}

const idProperty = { description: 'The task id from task_list or task_add, like t-1a2b3c4d', type: JsonSchemaType.STRING };

export function buildTaskToolDefinitions(): OpenAIToolDefinition[] {
	return [
		tool(
			'task_add',
			'File something that needs doing as a task on the person\'s Home page. Do this yourself whenever a chat (or something you read, like an email or a message) holds work: something to do now, to do later, or to remember. Starts as "to do". To have it done later on its own, schedule it with schedule_create and its task id.',
			{
				details: { description: 'What exactly is wanted, so it can be picked up later with no chat around it', type: JsonSchemaType.STRING },
				source: { description: 'Where it came from, in a few words, if not this chat (e.g. "a page I was watching", "a scheduled job")', type: JsonSchemaType.STRING },
				title: { description: 'What is to be done, in a few words', type: JsonSchemaType.STRING }
			},
			['title']
		),
		tool('task_list', 'See the task list: what is to do, being worked on, and waiting for the person to review.', {}, []),
		tool(
			'task_update',
			'Change a task. Set status "doing" when you start it. Finished and the person should check it: status "review" AND a note saying what to check. Could not finish because you need something from them (a decision, a file, a password, an answer): status "input" AND a note with the exact question. Both appear in their "For you to review" list and tell them. Use "done" only for a task that needs no review.',
			{
				details: { type: JsonSchemaType.STRING },
				id: idProperty,
				note: { description: 'For review: what you did and what to check. For input: the question they must answer.', type: JsonSchemaType.STRING },
				status: { description: 'todo, doing, review, input or done', type: JsonSchemaType.STRING },
				title: { type: JsonSchemaType.STRING }
			},
			['id']
		),
		tool('task_delete', 'Delete a task that is to do or being worked on (not one waiting for review).', { id: idProperty }, ['id'])
	];
}
