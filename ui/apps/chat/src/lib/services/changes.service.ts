/**
 * Prepared changes (the card under a Google Sheets write): read the record, deny it, ask for its undo. Approving is NOT here: the desktop app
 * fetches the record itself, shows its own native dialog and signs what it showed (desktop/schedule/controller.js); this page only asks it to.
 * Every request carries the page token, and deny and undo name the chat the card belongs to (the store refuses another chat's change).
 */
import { STORE_URL } from './remote-db';
import { logEvent } from './runlog';
import { StoreError, storeFetch } from './store-error';
import { type ChangeRecord, parseChange } from '#lib/utils/change-approve.ts';
import { createUiToken, UI_TOKEN_HEADER } from '#lib/utils/ui-token.ts';

const uiToken = createUiToken(STORE_URL);

async function ask(method: 'GET' | 'POST', path: string, body?: string, retried = false): Promise<Record<string, unknown>> {
	const headers: Record<string, string> = { [UI_TOKEN_HEADER]: await uiToken.get() };

	if (body !== undefined) headers['content-type'] = 'application/json';

	const response = await storeFetch(`${STORE_URL}${path}`, { body, headers, method });

	if (response.status === 403 && !retried) {
		uiToken.reset(); // the store may have been restarted: one fresh token, one more try

		return ask(method, path, body, true);
	}

	const data: Record<string, unknown> = await response.json().catch(() => ({}));

	if (!response.ok) throw new StoreError(response.status, String(data.error ?? `status ${response.status}`));

	return data;
}

function record(data: Record<string, unknown>): ChangeRecord {
	const change = parseChange(data.change);

	if (!change) throw new StoreError(502, 'The chat store sent a change this page cannot read.');

	return change;
}

/** The change as the store holds it now. A StoreError with status 404 means the store was restarted (changes are kept in memory only). */
/** The card names its chat: the store shows it only that chat's changes. */
export async function getChange(id: string, conversationId: string): Promise<ChangeRecord> {
	return record(await ask('GET', `/api/changes/${encodeURIComponent(id)}?convId=${encodeURIComponent(conversationId)}`));
}

export async function denyChange(id: string, conversationId: string): Promise<ChangeRecord> {
	logEvent('change.card', conversationId, { action: 'deny', id });

	return record(await ask('POST', '/api/changes/deny', JSON.stringify({ convId: conversationId, id })));
}

/** Prepares the change that puts the old values back. It is a NEW change that still has to be approved. */
export async function undoChange(id: string, conversationId: string): Promise<ChangeRecord> {
	logEvent('change.card', conversationId, { action: 'undo', id });

	return record(await ask('POST', '/api/changes/undo', JSON.stringify({ convId: conversationId, id })));
}

/** What the desktop app answers to an approval. `change` is the record as it is after (written, stale, ...). */
export interface ApproveChangeOutcome {
	ok: boolean;
	cancelled: boolean;
	error?: string;
	change: ChangeRecord | null;
}

/** True where the desktop app can show the native dialog. */
export const canApproveChanges = (): boolean => typeof window !== 'undefined' && Boolean(window.desktop?.schedule);

/** Asks the desktop app to show the change in its own dialog and sign it only if the person presses Approve there. The page sends the id and nothing else. */
export async function approveChange(id: string, conversationId: string): Promise<ApproveChangeOutcome> {
	logEvent('change.card', conversationId, { action: 'approve', id });

	const bridge = typeof window === 'undefined' ? undefined : window.desktop?.schedule;

	if (!bridge) return { cancelled: false, change: null, error: "Approving a change needs Margin's desktop app: it asks you in a native macOS dialog.", ok: false };

	const reply = await bridge.run('approve-change', { id });

	return { cancelled: reply.cancelled === true, change: parseChange(reply.change), error: typeof reply.error === 'string' ? reply.error : undefined, ok: reply.ok === true };
}
