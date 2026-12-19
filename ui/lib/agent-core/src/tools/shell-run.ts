/**
 * Runs one shell command through the chat store's fence: `POST /api/shell/stream` (store/src/chatstore/shell_routes.py), the route the app uses.
 * A headless client (margin-cli) calls this; the fetch lives here so the client's tool code makes no network call of its own.
 * The words of every failure are the app's (`shell.service.ts`): the store's 503, 429, 413, 403 and other refusals come back as a tool error the
 * model can read, a stream that ends without its `done` line is an error and never a success, and only an abort is thrown.
 * `approved` is true only when the caller passes exactly true (margin-cli: after a person's yes, or in approve-all mode): the store then opens the machine for that one command.
 */
import { asNumber, asString, isRecord, tryParseJson } from '../json.js';
import type { JsonObject } from '../json.js';
import {
	SHELL_MAYBE_RAN,
	SHELL_NOT_RUN,
	SHELL_UNAVAILABLE,
	shellResultText,
	withNotRun,
	type ShellAnswer
} from '../shell-tool.js';
import type { StorePorts, ToolOutput } from './types.js';

export const SHELL_STREAM_PATH = '/api/shell/stream';
export const SHELL_TOKEN_HEADER = 'x-margin-ui';
export const SHELL_CONVERSATION_HEADER = 'x-conversation-id';

/** Why a command never reached the fence, or null when it ran (or may have). */
export type ShellRefusalKind = 'store-503' | 'store-4xx' | 'store-unreachable';

export interface FencedShellRun {
	output: ToolOutput;
	/** the store's `done` line when the command ran to its end; null when it was refused or the stream broke */
	answer: ShellAnswer | null;
	/** the command was started (it may have run in part even when `answer` is null) */
	started: boolean;
	refusal: ShellRefusalKind | null;
	/** the store's HTTP status when it refused (403 means its page token or a guard said no) */
	status: number | null;
}

function failure(content: string, refusal: ShellRefusalKind | null, started: boolean, status: number | null = null): FencedShellRun {
	return { answer: null, output: { content, isError: true }, refusal, started, status };
}

/** A whole number of seconds, or none (the store then uses its default): a model may send 30.5, 0 or nonsense. */
export function wholeSeconds(timeout: number | undefined): number | undefined {
	if (timeout === undefined || !Number.isFinite(timeout)) return undefined;

	const seconds = Math.round(timeout);

	return seconds >= 1 ? seconds : undefined;
}

/** The store's `done` object as an answer: each field is checked, nothing is cast. */
function answerOf(done: JsonObject): ShellAnswer {
	const output = asString(done.output);
	const exit = asNumber(done.exit_code);
	const job = asNumber(done.job);
	const survivors = asNumber(done.survivors);
	const nested = typeof done.nested === 'boolean' ? done.nested : undefined;

	return {
		...(done.detached === true ? { detached: true } : {}),
		...(exit !== undefined ? { exit_code: exit } : {}),
		...(done.fence_refused === true ? { fence_refused: true } : {}),
		...(job !== undefined ? { job } : {}),
		...(output !== undefined ? { output } : {}),
		...(survivors !== undefined ? { survivors } : {}),
		...(nested !== undefined ? { nested } : {}),
		...(done.timed_out === true ? { timed_out: true } : {})
	};
}

/** One JSON object per line: `{job}`, `{text}`, `{gap}`, `{done}`. The result is the `done` line; a stream that ends without it is an error. */
async function readStream(body: ReadableStream<Uint8Array>, signal?: AbortSignal): Promise<FencedShellRun> {
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let pending = '';
	let done: ShellAnswer | null = null;

	const take = (line: string): void => {
		if (!line.trim()) return;

		const event = tryParseJson(line);

		if (event === null || !isRecord(event)) return; // a damaged line is skipped: the result still comes from `done`

		if (isRecord(event.done)) done = answerOf(event.done);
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
		if (signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw error;

		return failure(`The command's output stopped before it finished. ${SHELL_MAYBE_RAN}`, null, true);
	}

	if (!done) return failure(`The command's output ended before it finished. ${SHELL_MAYBE_RAN}`, null, true);

	const answer: ShellAnswer = done;

	// `{gap: N}` lines (bytes dropped while streaming) only matter to a live view: the result is the store's own `done` output, as the app's is
	return { answer, output: shellResultText(answer), refusal: null, started: true, status: 200 };
}

/** What the store said when it refused: its `error` text, or ''. */
async function reasonOf(response: Response): Promise<string> {
	const body = tryParseJson(await response.text().catch(() => ''));

	return body !== null && isRecord(body) ? (asString(body.error) ?? '') : '';
}

export async function runFencedShell(
	http: StorePorts,
	args: { command: string; timeout?: number; approved?: boolean },
	conversationId: string,
	signal?: AbortSignal
): Promise<FencedShellRun> {
	let response: Response;

	try {
		response = await http.fetch(`${http.storeUrl}${SHELL_STREAM_PATH}`, {
			body: JSON.stringify({ approved: args.approved === true, command: args.command, timeout: wholeSeconds(args.timeout) }),
			headers: {
				'content-type': 'application/json',
				[SHELL_TOKEN_HEADER]: await http.pageToken(signal),
				[SHELL_CONVERSATION_HEADER]: conversationId
			},
			method: 'POST',
			signal
		});
	} catch (error) {
		if (signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw error;

		return failure(`The chat store could not be reached. ${SHELL_NOT_RUN}`, 'store-unreachable', false);
	}

	if (response.ok && response.body) return readStream(response.body, signal);

	const reason = await reasonOf(response);

	if (response.status === 503) return failure(SHELL_UNAVAILABLE, 'store-503', false, 503);

	if (response.status === 429) return failure(withNotRun(reason || 'Too many commands are running.'), 'store-4xx', false, 429);

	if (response.status === 413) return failure(`The command is too long. ${SHELL_NOT_RUN}`, 'store-4xx', false, 413);

	if (response.status === 403) http.resetToken(); // a restarted store answers 403 to the old token

	return failure(withNotRun(reason || `The store refused the command (${response.status}).`), 'store-4xx', false, response.status);
}
