/**
 * Runs the computer-control tools through the desktop app (preload bridge `window.desktop.computer`). The app's main
 * process asks the person and enforces the rules; this only carries the request. A refusal or a failure comes back as
 * a tool error the model can read, never as a crash.
 */
import { logEvent } from './runlog';
import { describeError } from './store-error';
import type { ToolExecutionResult } from '#lib/types/index.ts';
import { type ComputerReply, type ComputerToolName,formatComputerReply, toComputerRequest } from '#lib/utils/computer-tool.ts';

export async function executeComputerTool(toolName: ComputerToolName, args: Record<string, unknown>, conversationId: string | null): Promise<ToolExecutionResult> {
	const built = toComputerRequest(toolName, args);

	if ('error' in built) return { content: built.error, isError: true };

	const bridge = typeof window === 'undefined' ? undefined : window.desktop?.computer;

	if (!bridge) return { content: 'Computer control only exists in the desktop app.', isError: true };

	try {
		const reply = (await bridge.run(built.action, built.args)) as ComputerReply;

		logEvent('computer.action', conversationId, { action: toolName, ok: reply.ok === true });

		if (!reply.ok) return { content: `Computer error: ${reply.error ?? 'unknown'}`, isError: true };

		return { content: formatComputerReply(toolName, reply), isError: false };
	} catch (error) {
		return { content: `Computer error: ${describeError(error)}`, isError: true };
	}
}
