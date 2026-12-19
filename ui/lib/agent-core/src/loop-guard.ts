/**
 * Stops the "think, act, observe" loop from going round and round.
 *
 * A model can get stuck: it runs the same tool with the same arguments, gets the same answer, and tries
 * again, until the context is full. This watches the tool calls of one run:
 *   - the third identical call (same tool, same arguments) that has already given the same result twice
 *     is blocked, and the model is told so;
 *   - three blocked calls in a row stop the run.
 * A call that repeats but whose result changed (a build, `git status` after an edit) is not a loop. Tools
 * that are meant to be polled are never counted.
 */
const WINDOW = 12;
const IDENTICAL_BEFORE_BLOCK = 2;
export const BLOCKS_BEFORE_STOP = 3;
const POLLED_TOOLS = new Set(['background_task']);

function hash(text: string): string {
	let h = 5381;

	for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;

	return `${text.length}:${h}`;
}

export function callKey(toolName: string, argsJson: string): string {
	let args = argsJson ?? '';

	try {
		args = JSON.stringify(sortKeys(JSON.parse(argsJson || '{}')));
	} catch {
		/* keep the text as it is */
	}

	return `${toolName}\u0000${args}`;
}

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

function sortKeys(value: JsonValue): JsonValue {
	if (Array.isArray(value)) return value.map(sortKeys);

	if (value && typeof value === 'object') {
		return Object.fromEntries(
			Object.entries(value)
				.sort(([a], [b]) => a.localeCompare(b))
				.map(([k, v]) => [k, sortKeys(v)])
		);
	}

	return value;
}

export type LoopVerdict = { action: 'run' } | { action: 'block'; times: number } | { action: 'stop' };

export class LoopGuard {
	private recent: { key: string; result: string }[] = [];
	private blocksInRow = 0;

	/** Ask before running a call. */
	check(toolName: string, argsJson: string): LoopVerdict {
		if (POLLED_TOOLS.has(toolName)) return { action: 'run' };

		const key = callKey(toolName, argsJson);
		const same = this.recent.filter((c) => c.key === key);
		const last = same.slice(-IDENTICAL_BEFORE_BLOCK);
		const looping =
			last.length === IDENTICAL_BEFORE_BLOCK && last.every((c) => c.result === last[0].result);

		if (!looping) {
			this.blocksInRow = 0;

			return { action: 'run' };
		}

		this.blocksInRow++;

		return this.blocksInRow >= BLOCKS_BEFORE_STOP
			? { action: 'stop' }
			: { action: 'block', times: same.length };
	}

	/** Tell it what a call that ran gave back. */
	record(toolName: string, argsJson: string, result: string): void {
		if (POLLED_TOOLS.has(toolName)) return;

		this.recent.push({ key: callKey(toolName, argsJson), result: hash(result) });

		if (this.recent.length > WINDOW) this.recent.shift();
	}
}

export const REPEAT_BLOCKED_MESSAGE = (toolName: string, times: number): string =>
	`Blocked: you already called ${toolName} with these exact arguments ${times} times and got the same result each time. Repeating it will not change anything. Stop repeating it: answer the user with what you have, or try something different.`;
