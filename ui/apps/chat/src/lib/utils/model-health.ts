/**
 * ONE place that says what state the chat model is in, in words and as a status. Every screen that shows the model (the Systems
 * page, Home's Systems line, the activity chart, the chat's error dialog) reads it from here, so none of them decides health from
 * "the port answers" alone: llama-server can be alive and still fail every request (a GPU "Compute error", HTTP 500).
 *
 *   ok       it answers          loading  still loading the model
 *   failing  alive, cannot answer  down   nothing answers (or stopped on purpose)
 */
import type { DotState } from '#lib/components/app/misc/StatusDot.svelte';
import type { ModelRetryState, PartState } from '#lib/services/systems.service.ts';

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

/** The store's `retry` object (model_retry.py) read safely; undefined when it is missing or not that shape. */
export function parseModelRetry(value: unknown): ModelRetryState | undefined {
	if (typeof value !== 'object' || value === null) return undefined;

	if (!('phase' in value) || (value.phase !== 'idle' && value.phase !== 'retrying' && value.phase !== 'gave_up')) return undefined;

	if (!('attempt' in value) || typeof value.attempt !== 'number' || !('of' in value) || typeof value.of !== 'number') return undefined;

	return { attempt: value.attempt, nextInSeconds: 'nextInSeconds' in value && typeof value.nextInSeconds === 'number' ? value.nextInSeconds : null, of: value.of, phase: value.phase };
}

export interface ModelRetryLine {
	text: string;
	/** pulsing grey while Margin is still trying, red once it has stopped: shape AND colour, never amber */
	dot: DotState;
	/** after the last try the person gets the restart button */
	restart: boolean;
}

/**
 * What Home says while the model fails (C-172): the try and the seconds to the next one, then "Down" when Margin has stopped.
 * null when there is nothing to add: nothing is wrong, a restart is loading the model, or the store sent no retry information.
 */
export function modelRetryLine(health: ModelHealth, retry: ModelRetryState | undefined): ModelRetryLine | null {
	if (!retry || health === 'ok' || health === 'loading') return null;

	if (retry.phase === 'retrying') {
		const wait = retry.nextInSeconds === null ? '' : `, next in ${retry.nextInSeconds}s`;

		return { dot: 'starting', restart: false, text: `Retrying the chat model: try ${retry.attempt + 1} of ${retry.of}${wait}.` };
	}

	if (retry.phase === 'gave_up') return { dot: 'down', restart: true, text: `Down: the chat model did not come back after ${retry.of} tries, so Margin stopped trying.` };

	return null;
}
