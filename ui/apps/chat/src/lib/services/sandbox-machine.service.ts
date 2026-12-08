/**
 * Runs the sandbox machine's tools by asking the chat store, which owns the containers.
 * A failure comes back as a tool error the model can read ("Docker is not running ..."), never as a crash.
 */
import { STORE_URL } from './remote-db';
import { logEvent } from './runlog';
import type { ToolExecutionResult } from '#lib/types/index.ts';
import {
	SANDBOX_CHECK,
	SANDBOX_RESET,
	SANDBOX_RUN,
	formatCheckResult,
	formatRunResult
} from '#lib/utils/sandbox-machine-tool.ts';
import { describeError } from './store-error';

async function post(path: string, body: object, signal?: AbortSignal): Promise<{ ok: boolean; data: Record<string, unknown> }> {
	const response = await fetch(`${STORE_URL}/api/sandbox/${path}`, {
		body: JSON.stringify(body),
		headers: { 'content-type': 'application/json' },
		method: 'POST',
		signal
	});
	const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;

	return { data, ok: response.ok };
}

export async function executeSandboxMachineTool(
	toolName: string,
	args: Record<string, unknown>,
	conversationId: string | null,
	signal?: AbortSignal
): Promise<ToolExecutionResult> {
	try {
		if (toolName === SANDBOX_RUN) {
			const command = typeof args.command === 'string' ? args.command : '';
			const { data, ok } = await post(
				'run',
				{
					background: args.background === true,
					command,
					timeout: Number(args.timeout_seconds) || 120
				},
				signal
			);

			if (!ok) return { content: `Sandbox error: ${data.error ?? 'unknown'}`, isError: true };

			logEvent('sandbox.run', conversationId, {
				background: args.background === true,
				exitCode: data.exitCode ?? null,
				job: data.job,
				seconds: data.seconds,
				timedOut: data.timedOut === true
			});

			return { content: formatRunResult(data), isError: Boolean(data.exitCode) && !data.background };
		}

		if (toolName === SANDBOX_CHECK) {
			const listing = args.job === undefined || args.job === null || args.job === '';
			const { data, ok } = await post(
				'check',
				listing ? {} : { job: Number(args.job), tail: Number(args.tail_lines) || 40 },
				signal
			);

			if (!ok) return { content: `Sandbox error: ${data.error ?? 'unknown'}`, isError: true };

			return { content: formatCheckResult(data), isError: false };
		}

		if (toolName === SANDBOX_RESET) {
			const { data, ok } = await post('reset', {}, signal);

			return ok
				? { content: 'The sandbox was reset: a fresh machine will start on the next command. Files in /work stay.', isError: false }
				: { content: `Sandbox error: ${data.error ?? 'unknown'}`, isError: true };
		}
	} catch (error) {
		if (error instanceof DOMException && error.name === 'AbortError') throw error;

		return { content: `Sandbox error: ${describeError(error)}`, isError: true };
	}

	return { content: `Unknown sandbox tool: ${toolName}`, isError: true };
}
