/**
 * The downloads Models shows (GET /api/downloads/status, store/src/chatstore/downloads_api.py) and the summary model's state (GET /api/models/catalog, models_catalog_routes.py).
 * The page decides nothing about files or fit: it shows what the store says and sends the person's clicks back. Every answer is checked here; a shape it does not know gives nothing,
 * never half an item.
 */
import { sizeText } from '#lib/utils/models-installed.ts';

export type DownloadRole = 'chat' | 'summary' | 'embedding';
export type DownloadState = 'queued' | 'downloading' | 'paused' | 'checking' | 'done' | 'failed' | 'cancelled' | 'skipped';

export interface DownloadItem {
	role: DownloadRole;
	id: string;
	label: string;
	state: DownloadState;
	doneBytes: number;
	totalBytes: number;
	secondsLeft: number | null;
	/** the store's plain sentence for this state (the reason, for a failure) */
	message: string;
	/** false: a download from Models (listed, never named in server.env); true: first run's chat model, or the summary model */
	use: boolean;
}

const STATES: readonly string[] = ['queued', 'downloading', 'paused', 'checking', 'done', 'failed', 'cancelled', 'skipped'];
const ACTIVE: readonly DownloadState[] = ['queued', 'downloading', 'paused', 'checking'];

function isState(value: string): value is DownloadState {
	return STATES.includes(value);
}

const DEFAULT_LABELS: Record<DownloadRole, string> = { chat: 'The model', embedding: 'Meaning-search model', summary: 'Summary model' };

function parseItem(role: DownloadRole, raw: object): DownloadItem | null {
	if (!('state' in raw) || typeof raw.state !== 'string' || !isState(raw.state)) return null;

	if (!('id' in raw) || typeof raw.id !== 'string' || raw.id === '') return null;

	if (!('doneBytes' in raw) || typeof raw.doneBytes !== 'number' || !('totalBytes' in raw) || typeof raw.totalBytes !== 'number') return null;

	return {
		doneBytes: raw.doneBytes,
		id: raw.id,
		label: 'label' in raw && typeof raw.label === 'string' && raw.label !== '' ? raw.label : DEFAULT_LABELS[role],
		message: 'message' in raw && typeof raw.message === 'string' ? raw.message : '',
		role,
		secondsLeft: 'secondsLeft' in raw && typeof raw.secondsLeft === 'number' ? raw.secondsLeft : null,
		state: raw.state,
		totalBytes: raw.totalBytes,
		use: !('use' in raw) || raw.use !== false
	};
}

/** The chat item (the answer's own fields), the summary item and the meaning-search model's item, when there are any (the store adds `embedding` only once it was asked for). */
export function parseDownloads(raw: object | null): DownloadItem[] {
	if (raw === null) return [];

	const items: DownloadItem[] = [];
	const chat = parseItem('chat', raw);

	if (chat) items.push(chat);

	const summaryRaw = 'summary' in raw && typeof raw.summary === 'object' ? raw.summary : null;
	const summary = summaryRaw === null ? null : parseItem('summary', summaryRaw);

	if (summary) items.push(summary);

	const embeddingRaw = 'embedding' in raw && typeof raw.embedding === 'object' ? raw.embedding : null;
	const embedding = embeddingRaw === null ? null : parseItem('embedding', embeddingRaw);

	if (embedding) items.push(embedding);

	return items;
}

/**
 * What Models shows: a model downloaded from here that is running, paused or failed, and the summary model while it downloads or after it failed. A first-run download of
 * the chat model that is already chatting is not shown (nothing on this page can act on it), nor is anything finished or cancelled.
 */
export function visibleDownloads(items: DownloadItem[]): DownloadItem[] {
	return items.filter((item) => {
		const shown = ACTIVE.includes(item.state) || item.state === 'failed';

		return shown && (item.role !== 'chat' || !item.use);
	});
}

const STATUS: Record<DownloadState, string> = {
	cancelled: 'Cancelled',
	checking: 'Checking the file',
	done: 'Ready',
	downloading: 'Downloading',
	failed: 'Did not finish',
	paused: 'Paused',
	queued: 'Waiting',
	skipped: 'Skipped'
};

function timeLeft(seconds: number | null): string {
	if (seconds === null || !Number.isFinite(seconds)) return '';

	if (seconds < 60) return 'less than a minute left';

	const minutes = Math.round(seconds / 60);

	if (minutes < 90) return `about ${minutes} minute${minutes === 1 ? '' : 's'} left`;

	return `about ${Math.round(minutes / 60)} hours left`;
}

/** One short status word, one line of numbers (or the reason for a failure) and the percent for the bar. */
export function downloadWords(item: DownloadItem): { status: string; line: string; percent: number } {
	const percent = item.totalBytes > 0 ? Math.min(100, Math.max(0, Math.floor((item.doneBytes / item.totalBytes) * 100))) : 0;
	const numbers = [`${sizeText(item.doneBytes)} of ${sizeText(item.totalBytes)}`, item.state === 'downloading' ? timeLeft(item.secondsLeft) : ''].filter((part) => part !== '').join(', ');

	return { line: item.state === 'failed' && item.message !== '' ? item.message : numbers, percent, status: STATUS[item.state] };
}

export type SummaryState = 'installed' | 'downloading' | 'available' | 'unavailable';

export interface CatalogSummary {
	id: string;
	label: string;
	bytes: number;
	state: SummaryState;
	/** the store's short line: why it cannot be set up, or '' */
	words: string;
}

const SUMMARY_STATES: readonly string[] = ['installed', 'downloading', 'available', 'unavailable'];

function isSummaryState(value: string): value is SummaryState {
	return SUMMARY_STATES.includes(value);
}

/** The summary model out of GET /api/models/catalog, or null when there is none or it is not that shape. */
export function parseCatalogSummary(raw: object | null): CatalogSummary | null {
	if (raw === null || !('summary' in raw) || typeof raw.summary !== 'object' || raw.summary === null) return null;

	const s = raw.summary;

	if (!('id' in s) || typeof s.id !== 'string' || !('label' in s) || typeof s.label !== 'string' || !('bytes' in s) || typeof s.bytes !== 'number') return null;

	if (!('state' in s) || typeof s.state !== 'string' || !isSummaryState(s.state)) return null;

	return { bytes: s.bytes, id: s.id, label: s.label, state: s.state, words: 'words' in s && typeof s.words === 'string' ? s.words : '' };
}

/** A download of this model is queued, running, paused or being checked: its files belong to the download, so the store refuses to delete them (models_delete.py). */
export function isBeingDownloaded(items: DownloadItem[], id: string): boolean {
	return items.some((i) => i.id === id && ['queued', 'downloading', 'paused', 'checking'].includes(i.state));
}
