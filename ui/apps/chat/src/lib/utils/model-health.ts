/**
 * ONE place that says what state the chat model is in, in words and as a status. Every screen that shows the model (the Systems
 * page, Home's Systems line, the activity chart, the chat's error dialog) reads it from here, so none of them decides health from
 * "the port answers" alone: llama-server can be alive and still fail every request (a GPU "Compute error", HTTP 500).
 *
 *   ok       it answers          loading  still loading the model
 *   failing  alive, cannot answer  down   nothing answers (or stopped on purpose)
 */
import type { DotState } from '#lib/components/app/misc/StatusDot.svelte';
import type { PartState } from '#lib/services/systems.service.ts';

export type ModelHealth = 'ok' | 'loading' | 'failing' | 'down';

export const FAILING_WORDS = 'Running but failing';
export const FAILING_REASON = 'The model server is on but cannot answer. This usually clears after a restart.';
/** For Home and jobs: shorter, and says where to go. */
export const FAILING_HOME = 'The chat model is running but failing. Restart it from Systems.';
export const DOWN_HOME = 'The chat model is stopped, so chats cannot answer.';

/** A server error text from the model that means "alive but cannot answer" (llama-server: HTTP 500 "Compute error"), as opposed to a bad request. */
const MODEL_FAILURE = /compute error|failed to (?:decode|process)|ggml|metal|out of memory|internal server error|server error \(5\d\d\)/i;

export const isModelFailure = (message: string): boolean => MODEL_FAILURE.test(message);

/** The state of the model part: the store's probe when it gave one, else what the process alone says. */
export function modelHealthOf(model: Pick<PartState, 'running' | 'health'>): ModelHealth {
	if (model.health) return model.health === 'ok' && !model.running ? 'down' : model.health;

	return model.running ? 'ok' : 'down';
}

export interface ModelStatus {
	text: string;
	tone: 'good' | 'bad' | 'quiet';
	starting?: boolean;
	hint?: string;
}

/** The status pill for the model row. `busy`: it is answering a message right now. `runningHint`: the text for "Running since ...". */
export function modelStatus(model: Pick<PartState, 'running' | 'health'>, busy: boolean, runningHint: string): ModelStatus {
	const health = modelHealthOf(model);

	if (health === 'failing') return { hint: FAILING_REASON, text: FAILING_WORDS, tone: 'bad' };

	if (health === 'loading') return { hint: 'The model is loading. This can take a minute.', starting: true, text: 'Loading', tone: 'quiet' };

	if (health === 'down') return { text: 'Stopped', tone: 'bad' };

	return { hint: busy ? 'Answering a message right now.' : runningHint, text: busy ? 'Answering' : 'Running', tone: 'good' };
}

/** The dot for the model wherever only a dot and a short label fit (the activity chart's header, Home's line). */
export function modelDot(health: ModelHealth): DotState {
	return health === 'ok' ? 'running' : health === 'loading' ? 'starting' : 'down';
}
