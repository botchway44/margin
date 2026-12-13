/**
 * The change card under a tool call that only PREPARED a change (a Google Sheets write, docs/plans/google-sheets-write.md section 6).
 * Pure: no store, no network. The card is drawn from the record the chat store holds, found by an id the store made, never from the
 * model's words. The card can show Approve, but approving is done by the desktop app's own dialog (it fetches the record itself and signs
 * what it showed); nothing here can approve.
 */

export type ChangeValue = string | number | boolean;
export type ChangeState = 'waiting' | 'written' | 'denied' | 'stale' | 'expired' | 'failed' | 'undone';

export interface ChangeCell {
	a1: string;
	/** what the cell held, as a person sees it (empty text for an empty cell) */
	beforeShown: string;
	after: ChangeValue;
}

export interface ChangeRecord {
	id: string;
	kind: 'write' | 'undo';
	account: string;
	spreadsheetTitle: string;
	tabTitle: string;
	/** "Owned by bob@example.com, not by ana@example.com." or "" */
	ownerNote: string;
	cells: ChangeCell[];
	state: ChangeState;
	/** stale: what the changed cells hold now, by address */
	nowShown: Record<string, string>;
	error: string;
	writtenAt: number | null;
	canUndo: boolean;
	/** the undo change that waits for this one (or undid it), or an empty text */
	undoId: string;
}

/** The store writes this first line itself (store/src/chatstore/google_sheets_write.py, "Prepared c-...: 3 cells wait ..."); an error reply never starts so. */
const PREPARED = /^Prepared (c-[0-9a-f]{12}): \d+ cells? waits? for the person's approval on the card below\./;

/** The change id in a tool result (the store's own first line), or null. Only the first line of a non-error result counts, so text inside a cell cannot make a card. */
export function changeIdFromResult(result: string | undefined, isError?: boolean): string | null {
	if (!result || isError === true) return null;

	return PREPARED.exec(result)?.[1] ?? null;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const isValue = (value: unknown): value is ChangeValue => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
const isState = (value: unknown): value is ChangeState => ['waiting', 'written', 'denied', 'stale', 'expired', 'failed', 'undone'].includes(String(value));

/** The store's record (GET /api/changes/<id>) in the shape the card uses, or null when it is not one. */
export function parseChange(raw: unknown): ChangeRecord | null {
	if (!isRecord(raw) || typeof raw.id !== 'string' || !isRecord(raw.target) || !Array.isArray(raw.cells)) return null;

	const state = raw.state;

	if (!isState(state)) return null;

	const cells: ChangeCell[] = [];

	for (const cell of raw.cells) {
		if (!isRecord(cell) || typeof cell.a1 !== 'string' || !isValue(cell.after)) return null;

		cells.push({ a1: cell.a1, after: cell.after, beforeShown: text(cell.beforeShown) });
	}

	const now: Record<string, string> = {};

	if (isRecord(raw.nowShown)) for (const [a1, shown] of Object.entries(raw.nowShown)) now[a1] = text(shown);

	return {
		account: text(raw.account),
		canUndo: raw.canUndo === true,
		cells,
		error: text(raw.error),
		id: raw.id,
		kind: raw.kind === 'undo' ? 'undo' : 'write',
		nowShown: now,
		ownerNote: text(raw.target.ownerNote),
		spreadsheetTitle: text(raw.target.spreadsheetTitle),
		state,
		tabTitle: text(raw.target.tabTitle),
		undoId: text(raw.undoId),
		writtenAt: typeof raw.writtenAt === 'number' ? raw.writtenAt : null
	};
}

export const CLIP = 120;
/** More cells than this and the card shows the first PREVIEW_ROWS and a "Review all" button: nobody approves cells they could not see. */
export const MAX_ROWS = 8;
export const PREVIEW_ROWS = 5;

/** A value as the card shows it: `(empty)`, line breaks and tabs written out, spaces at the ends made visible, clipped. `clipped` says the whole is longer. */
export function shownValue(value: ChangeValue, limit: number = CLIP): { text: string; clipped: boolean; empty: boolean } {
	const plain = typeof value === 'boolean' ? (value ? 'TRUE' : 'FALSE') : String(value);

	if (plain === '') return { clipped: false, empty: true, text: '(empty)' };

	let out = plain.replace(/\r/g, '\\r').replace(/\n/g, '\\n').replace(/\t/g, '\\t');

	out = out.replace(/^ +/, (spaces) => '␣'.repeat(spaces.length)).replace(/ +$/, (spaces) => '␣'.repeat(spaces.length));

	return out.length > limit ? { clipped: true, empty: false, text: `${out.slice(0, limit)}…` } : { clipped: false, empty: false, text: out };
}

/** The rows the card lists, and how many more it leaves for the review dialog. */
export function previewRows(cells: ChangeCell[]): { rows: ChangeCell[]; more: number } {
	return cells.length <= MAX_ROWS ? { more: 0, rows: cells } : { more: cells.length - PREVIEW_ROWS, rows: cells.slice(0, PREVIEW_ROWS) };
}

/** What the card says once the record is known, as one line (Approve/Deny/Undo are separate). */
export function phaseLine(record: ChangeRecord): string {
	const count = `${record.cells.length} cell${record.cells.length === 1 ? '' : 's'}`;

	switch (record.state) {
		case 'written':
			if (record.kind === 'undo') return 'Undone: the old values are back.';

			return record.writtenAt ? `Written at ${clock(record.writtenAt)}.` : 'Written.';

		case 'denied':
			return 'Not written: you denied it.';

		case 'stale':
			return 'Changed since you looked: nothing was written.';

		case 'expired':
			return 'Expired: nothing was written. Ask again.';

		case 'failed':
			return record.error || `Not written: Google refused the change (${count}).`;

		case 'undone':
			return 'Undone: the old values are back.';

		default:
			return '';
	}
}

export const GONE_LINE = 'Margin was restarted, so this request is gone. Ask again.';

export function clock(epochSeconds: number): string {
	return new Date(epochSeconds * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** "Change 3 cells in Hiring tracker" / "Undo: put back 3 cells in Hiring tracker". */
export function headline(record: ChangeRecord): string {
	const n = record.cells.length;
	const cells = `${n} cell${n === 1 ? '' : 's'}`;
	const title = record.spreadsheetTitle || 'a Google Sheet';

	return record.kind === 'undo' ? `Undo: put back ${cells} in ${title}` : `Change ${cells} in ${title}`;
}

/** What the person did in the desktop app's dialog, as the card's one note. */
export function outcomeNote(outcome: { ok: boolean; cancelled?: boolean; error?: string }): string {
	if (outcome.ok) return '';

	return outcome.cancelled ? 'Cancelled. Nothing was written.' : (outcome.error ?? 'Not approved.');
}
