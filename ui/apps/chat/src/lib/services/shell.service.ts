/**
 * The shell tool, through the chat store's fence: POST /api/shell/run (store/src/chatstore/shell_routes.py).
 * The command runs in a sandbox that can write only in the chat's folder and the folders the person
 * approved for this command (`once`). If the fence cannot run on this machine the store answers 503 and
 * the command is NOT run: there is no unfenced fallback here or in the store.
 * Every failure comes back as a tool error the model can read; only an abort is thrown.
 */
import { STORE_URL } from './remote-db';
import { explainStoreError } from './store-stale';
import type { ToolExecutionResult } from '#lib/types/index.ts';
import { fenceModelText, firstRefusedPath } from '#lib/utils/fence-words.ts';
import { createUiToken, UI_TOKEN_HEADER } from '#lib/utils/ui-token.ts';

const uiToken = createUiToken(STORE_URL);

export const SHELL_UNAVAILABLE =
	'The shell is not available on this machine: the fence that keeps commands inside the chat folder cannot run here. The command was not run.';
const NOT_RUN = 'The command was not run.';
const MAYBE_RAN = 'It may have run, in part: look at what it was meant to change before running it again.';

let fenceUnavailable = false;

/** True after the store answered 503 (the fence cannot run here) and until a command runs again: the shell then asks every time. */
export function shellFenceUnavailable(): boolean {
	return fenceUnavailable;
}

/** For the settings page and for tests: set or clear the "the fence cannot run here" state by hand. */
export function setFenceUnavailable(value: boolean): void {
	fenceUnavailable = value;
}

interface ShellAnswer {
	background?: boolean;
	detached?: boolean;
	job?: number;
	running?: boolean;
	error?: string;
	exit_code?: number;
	fence_refused?: boolean;
	output?: string;
	timed_out?: boolean;
}

function failure(content: string): ToolExecutionResult {
	return { content, isError: true };
}

function withNotRun(reason: string): string {
	return /not run/i.test(reason) ? reason : `${reason} ${NOT_RUN}`;
}

function startedInBackground(answer: ShellAnswer): ToolExecutionResult {
	const state = answer.running === false ? `It had already ended (exit code ${answer.exit_code ?? 'unknown'}).` : 'It is still running.';

	return {
		content: [answer.output ?? '', `[Started in the background as task ${answer.job}. ${state} The person can see it under the chat form and stop it there.]`]
			.filter((line) => line !== '')
			.join('\n'),
		isError: false
	};
}

function readable(answer: ShellAnswer): ToolExecutionResult {
	if (answer.detached) {
		return {
			content: [answer.output ?? '', `[Moved to the background as task ${answer.job} while it was running. It keeps running; the person can see it under the chat form and stop it there. The output above is what it had printed so far.]`]
				.filter((line) => line !== '')
				.join('\n'),
			isError: false
		};
	}

	const lines = [answer.output ?? ''];

	if (answer.timed_out) lines.push('[The command timed out and was stopped.]');

	if (answer.fence_refused) {
		lines.push(fenceModelText(firstRefusedPath(answer.output ?? '')));
	}

	lines.push(`[exit code ${answer.exit_code ?? 'unknown'}]`);

	return {
		content: lines.filter((line) => line !== '').join('\n'),
		isError: answer.exit_code !== 0 || answer.timed_out === true || answer.fence_refused === true
	};
}

/** A whole number of seconds, or none (the store then uses its default): a model may send 30.5, 0 or nonsense. */
function wholeSeconds(timeout: number | undefined): number | undefined {
	if (timeout === undefined || !Number.isFinite(timeout)) return undefined;

	const seconds = Math.round(timeout);

	return seconds >= 1 ? seconds : undefined;
}

/** What the person reads where the store dropped output: it only ever comes from a `{gap: N}` line (a number from the store), never from text a command printed. */
export function gapNotice(skipped: number): string {
	return `\n[... ${skipped} ${skipped === 1 ? 'byte' : 'bytes'} of output not shown: the command printed faster than the page could read ...]\n`;
}

/** One JSON object per line: `{text}` while the command runs, `{gap: N}` where N bytes of output were left out, `{done: {...}}` last. A stream that ends without `done` is an error, never a success. */
async function readStream(
	body: ReadableStream<Uint8Array>,
	onChunk: (text: string) => void,
	onJob: ((id: number) => void) | undefined,
	signal?: AbortSignal
): Promise<ToolExecutionResult> {
	const reader = body.getReader();
	const decoder = new TextDecoder();

	let pending = '';
	let done: ShellAnswer | null = null;

	const take = (line: string) => {
		if (!line.trim()) return;

		try {
			const event = JSON.parse(line) as { done?: ShellAnswer; gap?: number; job?: number; text?: string };

			if (typeof event.job === 'number') onJob?.(event.job);
			else if (typeof event.text === 'string') onChunk(event.text);
			else if (typeof event.gap === 'number' && Number.isSafeInteger(event.gap) && event.gap > 0)
				onChunk(gapNotice(event.gap));
			else if (event.done) done = event.done;
		} catch {
			// a damaged line is skipped: the result still comes from `done`
		}
	};

	try {
		for (;;) {
			const { done: finished, value } = await reader.read();

			if (finished) break;

			pending += decoder.decode(value, { stream: true });

			const lines = pending.split('\n');

			pending = lines.pop() ?? '';
			lines.forEach(take);
		}

		take(pending);
	} catch (error) {
		if (signal?.aborted || (error instanceof DOMException && error.name === 'AbortError'))
			throw error;

		return failure(`The command's output stopped before it finished. ${MAYBE_RAN}`);
	}

	if (!done) return failure(`The command's output ended before it finished. ${MAYBE_RAN}`);

	return readable(done);
}

/** The headers of every store route that runs or follows a fenced command: the page token and the conversation the command belongs to. */
export async function shellHeaders(conversationId: string, signal?: AbortSignal): Promise<Record<string, string>> {
	return {
		'content-type': 'application/json',
		[UI_TOKEN_HEADER]: await uiToken.get(signal),
		'x-conversation-id': conversationId
	};
}

/** The page token went stale (the store restarted): forget it so the next call fetches a new one. */
export function forgetShellToken(): void {
	uiToken.reset();
}

export class ShellService {
	static async executeShell(
		args: { background?: boolean; command: string; timeout?: number },
		conversationId: string,
		once: string[],
		signal?: AbortSignal,
		/** Given, the output is streamed: called with each new piece while the command runs (the result is the same as without it). */
		onChunk?: (text: string) => void,
		/** Called with the store's id of the command as soon as it starts: the call can then be moved to the background. */
		onJob?: (id: number) => void
	): Promise<ToolExecutionResult> {
		let response: Response;

		try {
			response = await fetch(`${STORE_URL}/api/shell/${onChunk && !args.background ? 'stream' : 'run'}`, {
				body: JSON.stringify({
					background: args.background === true ? true : undefined,
					command: args.command,
					once,
					timeout: wholeSeconds(args.timeout)
				}),
				headers: {
					'content-type': 'application/json',
					[UI_TOKEN_HEADER]: await uiToken.get(signal),
					'x-conversation-id': conversationId
				},
				method: 'POST',
				signal
			});
		} catch (error) {
			if (signal?.aborted || (error instanceof DOMException && error.name === 'AbortError'))
				throw error;

			return failure(`The chat store could not be reached. ${NOT_RUN}`);
		}

		if (onChunk && !args.background && response.ok && response.body)
			return readStream(response.body, onChunk, onJob, signal);

		const answer: ShellAnswer = await response.json().catch(() => ({}));
		// an older store does not know a route (404 "unknown action"): the same plain sentence as everywhere else, never the raw error
		const reason = explainStoreError(response.status, typeof answer.error === 'string' ? answer.error : '');

		fenceUnavailable = response.status === 503;

		if (response.status === 503) return failure(SHELL_UNAVAILABLE);

		if (response.status === 429) return failure(withNotRun(reason || 'Too many commands are running.'));

		if (response.status === 413) return failure(`The command is too long. ${NOT_RUN}`);

		if (response.status === 403) uiToken.reset(); // a restarted store answers 403 to the old token

		if (!response.ok)
			return failure(withNotRun(reason || `The store refused the command (${response.status}).`));

		if (args.background && typeof answer.job === 'number') return startedInBackground(answer);

		return readable(answer);
	}
}
