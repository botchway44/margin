/**
 * Runs the browser tools. A tab named bg-N lives in the headless browser (the chat store runs it in a container);
 * app-N lives in the desktop app's visible browser window (reached through the preload bridge, so it only exists
 * in the desktop app). A failure comes back as a tool error the model can read, never as a crash.
 */
import { asFallback, type FallbackWhy, openWithFallback } from './browser-fallback';
import { addPdfTextCopies } from './browser-pdf-text.service';
import { findUploadFile } from './browser-upload.service';
import { STORE_URL } from './remote-db';
import { logEvent } from './runlog';
import { describeError } from './store-error';
import { connectorPermissions } from '#lib/stores/connector-permissions.svelte.ts';
import type { ToolExecutionResult } from '#lib/types/index.ts';
import { downloadBlock, type DownloadNote } from '#lib/utils/browser-downloads.ts';
import {
	type BrowserToolName,
	type BrowserWhere,
	formatBrowserReply,
	parseTab,
	tabName,
	toRequest} from '#lib/utils/browser-tool.ts';
import { SIGNED_IN_SETTING_PLACE, SIGNED_IN_SOURCE, visibleTabs } from '#lib/utils/signed-in-access.ts';

type Reply = Record<string, unknown> & { ok?: boolean; error?: string; tab?: number; tabs?: { tab: number; url: string; title: string }[]; downloads?: DownloadNote[] };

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

/** The address an app-N tab shows now, for the approval card ("Read mail.example.com..."). '' when it cannot be told: the card then says it without a site. */
export async function appTabUrl(tab: unknown, signal?: AbortSignal, conversationId?: string | null): Promise<string> {
	const parsed = parseTab(tab);

	if (!parsed || parsed.where !== 'app') return '';

	try {
		// the tabs of the chat that is asking (a chat owns its tabs: desktop/browser/chat-tabs.js)
		const reply = await runApp({ action: 'tabs', ...(conversationId ? { chat: conversationId, report: true } : {}) }, signal);

		return (reply.tabs ?? []).find((t) => t.tab === parsed.id)?.url ?? '';
	} catch {
		return '';
	}
}

/** Does this chat already have a page open in the person's own browser? Read for the chat that is asking (a chat owns its tabs), never the chat on screen. null: it could not be told. */
export async function chatHasAppTab(conversationId: string, signal?: AbortSignal): Promise<boolean | null> {
	try {
		return ((await runApp({ action: 'tabs', chat: conversationId, report: true }, signal)).tabs ?? []).length > 0;
	} catch {
		return null;
	}
}

export async function executeBrowserTool(
	toolName: BrowserToolName,
	args: Record<string, unknown>,
	conversationId: string | null,
	signal?: AbortSignal,
	/** the site the person approved for a signed-in call: the desktop refuses the call when the page is on another site, and for an open when the page ends up on one */
	approvedHost?: string,
	/** the visible browser is known to be unavailable (Blocked; later the person's answer): a browser_open with where="app" goes to the background browser */
	fallbackWhy?: FallbackWhy
): Promise<ToolExecutionResult> {
	const built = toRequest(toolName, args);

	if ('error' in built) return { content: built.error, isError: true };

	let fell: FallbackWhy | null = null; // set once the background browser is asked in place of the visible one: every result after that says so, an error too

	try {
		// Listing tabs asks the background browser always, and the person's own pages (the signed-in browser) only under Always allow: a list is
		// a way to read them, so it follows the same setting. Under Needs approval or Blocked the desktop is not even asked.
		if (toolName === 'browser_tabs') {
			const setting = await connectorPermissions.check(SIGNED_IN_SOURCE, toolName, 'reads', signal, true);
			const bg = await runBackground(built.request, signal).catch(() => ({ tabs: [] }) as Reply);
			const app = setting === 'allow' ? await runApp({ ...built.request, ...(conversationId ? { chat: conversationId, report: true } : {}) }, signal).catch(() => ({ tabs: [] }) as Reply) : ({ tabs: [] } as Reply);
			const shown = visibleTabs(app.tabs ?? [], setting);
			const rows = [
				...(bg.tabs ?? []).map((t) => `${tabName('background', t.tab)}: ${t.title ? `"${t.title}" ` : ''}${t.url}`),
				...shown.tabs.map((t) => `${tabName('app', t.tab)}${(app as { active?: number }).active === t.tab ? ' (shown)' : ''}: ${t.title ? `"${t.title}" ` : ''}${t.url}`)
			];
			const taken = (app as { paused?: boolean }).paused ? 'The person has taken over the app browser: wait for them to hand it back.\n' : '';
			const note = setting === 'allow' ? '' : `\nThe person's signed-in browser is not listed: it needs their approval (${SIGNED_IN_SETTING_PLACE}). To use one of their pages, call browser_open with where="app" and they will be asked.`;

			return { content: (rows.length ? taken + rows.join('\n') : 'No tabs are open.') + note, isError: false };
		}

		const where = built.where as BrowserWhere;

		// the app browser is told which chat is asking: a download from a page this chat drives is saved in this chat's folder, and told in this result (browser/downloads.js)
		let uploaded: string | undefined;

		// the store decides which file may leave; the desktop attaches exactly that one (an upload is the app browser's only: toRequest refuses a background tab)
		if (toolName === 'browser_upload') {
			const found = await findUploadFile(conversationId, String(built.request.file ?? ''), signal);

			if ('refused' in found) return { content: `Browser error: ${found.refused}`, isError: true };

			built.request.resolved = { ino: found.file.ino, path: found.file.path, size: found.file.size };
			uploaded = found.file.name;
		}

		const asked = { ...built.request, ...(approvedHost === undefined ? {} : { expectHost: approvedHost }), ...(conversationId ? { chat: conversationId, report: true } : {}) };
		// where="app" never fails for lack of a visible browser: a page OPEN then runs in the hidden one (browser-fallback.ts); no other call does
		const opened =
			where === 'app' && toolName === 'browser_open'
				? await openWithFallback({ app: (s) => runApp(asked, s), background: (s) => runBackground(built.request, s), onFallback: (why) => (fell = why) }, signal, fallbackWhy)
				: null;
		const reply = opened ? opened.reply : where === 'app' ? await runApp(asked, signal) : await runBackground(built.request, signal);
		const usedWhere: BrowserWhere = opened?.why ? 'background' : where;

		logEvent('browser.action', conversationId, { action: toolName, downloads: reply.downloads?.length ?? 0, fallback: opened?.why ?? undefined, ok: reply.ok === true, where: usedWhere });
		await addPdfTextCopies(reply.downloads, conversationId, signal);

		if (!reply.ok) return asFallback({ content: `Browser error: ${reply.error ?? 'unknown'}${reply.downloads?.length ? `\n${downloadBlock(reply.downloads)}` : ''}`, isError: true }, fell);

		return asFallback({ content: formatBrowserReply(toolName, uploaded ? { ...reply, name: uploaded } : reply, usedWhere), isError: false }, fell, reply.tab);
	} catch (error) {
		if (error instanceof DOMException && error.name === 'AbortError') throw error;

		return asFallback({ content: `Browser error: ${describeError(error)}`, isError: true }, fell);
	}
}
