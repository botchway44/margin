/**
 * Runs the browser tools. A tab named bg-N lives in the headless browser (the chat store runs it in a container);
 * app-N lives in the desktop app's visible browser window (reached through the preload bridge, so it only exists
 * in the desktop app). A failure comes back as a tool error the model can read, never as a crash.
 */
import { STORE_URL } from './remote-db';
import { logEvent } from './runlog';
import type { ToolExecutionResult } from '#lib/types/index.ts';
import {
	formatBrowserReply,
	tabName,
	toRequest,
	type BrowserToolName,
	type BrowserWhere
} from '#lib/utils/browser-tool.ts';
import { describeError } from './store-error';

type Reply = Record<string, unknown> & { ok?: boolean; error?: string; tab?: number; tabs?: { tab: number; url: string; title: string }[] };

async function runBackground(request: Record<string, unknown>, signal?: AbortSignal): Promise<Reply> {
	const response = await fetch(`${STORE_URL}/api/browser/run`, {
		body: JSON.stringify(request),
		headers: { 'content-type': 'application/json' },
		method: 'POST',
		signal
	});
	const data = (await response.json().catch(() => ({}))) as Reply;

	return response.ok ? data : { error: String(data.error ?? `the store answered ${response.status}`), ok: false };
}

/** The desktop bridge cannot be cancelled, so stop waiting for it as soon as the turn is aborted ("Send immediately", Stop). */
function abortable<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
	if (!signal) return work;

	return new Promise<T>((resolve, reject) => {
		const stop = () => reject(new DOMException('The turn was stopped', 'AbortError'));

		if (signal.aborted) return stop();

		signal.addEventListener('abort', stop, { once: true });
		work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
	});
}

async function runApp(request: Record<string, unknown>, signal?: AbortSignal): Promise<Reply> {
	const bridge = typeof window === 'undefined' ? undefined : window.desktop?.browser;

	if (!bridge) {
		return { error: 'The visible app browser only exists in the desktop app. Use where="background" instead.', ok: false };
	}

	return (await abortable(bridge.run(String(request.action), request), signal)) as Reply;
}

export async function executeBrowserTool(
	toolName: BrowserToolName,
	args: Record<string, unknown>,
	conversationId: string | null,
	signal?: AbortSignal
): Promise<ToolExecutionResult> {
	const built = toRequest(toolName, args);

	if ('error' in built) return { content: built.error, isError: true };

	try {
		// listing tabs asks both browsers
		if (toolName === 'browser_tabs') {
			const [bg, app] = await Promise.all([runBackground(built.request, signal).catch(() => ({ tabs: [] }) as Reply), runApp(built.request, signal).catch(() => ({ tabs: [] }) as Reply)]);
			const rows = [
				...(bg.tabs ?? []).map((t) => `${tabName('background', t.tab)}: ${t.title ? `"${t.title}" ` : ''}${t.url}`),
				...(app.tabs ?? []).map((t) => `${tabName('app', t.tab)}: ${t.title ? `"${t.title}" ` : ''}${t.url}`)
			];
			const taken = (app as { paused?: boolean }).paused ? 'The person has taken over the app browser: wait for them to hand it back.\n' : '';

			return { content: rows.length ? taken + rows.join('\n') : 'No tabs are open.', isError: false };
		}

		const where = built.where as BrowserWhere;
		const reply = where === 'app' ? await runApp(built.request, signal) : await runBackground(built.request, signal);

		logEvent('browser.action', conversationId, { action: toolName, ok: reply.ok === true, where });
		if (!reply.ok) return { content: `Browser error: ${reply.error ?? 'unknown'}`, isError: true };

		return { content: formatBrowserReply(toolName, reply, where), isError: false };
	} catch (error) {
		if (error instanceof DOMException && error.name === 'AbortError') throw error;

		return { content: `Browser error: ${describeError(error)}`, isError: true };
	}
}
