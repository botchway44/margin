/**
 * Settings, Memory: what the store says about search by meaning (GET /api/search/hybrid/status, store/src/chatstore/hybrid_indexer.py) and the one status line made from it.
 * The page decides nothing: it checks the shape and writes the words. Counts only, never any text.
 */
import type { DownloadItem } from '#lib/utils/models-downloads.ts';

export interface HybridStatus {
	mode: 'on' | 'off';
	model: 'ready' | 'missing' | 'starting';
	modelFile: 'present' | 'missing';
	embedded: number;
	queued: number;
	/** why a switched-on worker waits, or null */
	waiting: string | null;
	/** a few words for a model that cannot be used (not downloaded, or not the expected file), or '' */
	reason: string;
}

function isCount(value: number): boolean {
	return Number.isFinite(value) && value >= 0;
}

/** The status route's answer, or null when it is not that shape (an older store has no such route). */
export function parseHybridStatus(raw: object | null): HybridStatus | null {
	if (raw === null) return null;

	if (!('mode' in raw) || (raw.mode !== 'on' && raw.mode !== 'off')) return null;

	if (
		!('model' in raw) ||
		(raw.model !== 'ready' && raw.model !== 'missing' && raw.model !== 'starting')
	)
		return null;

	if (!('model_file' in raw) || (raw.model_file !== 'present' && raw.model_file !== 'missing'))
		return null;

	if (
		!('embedded_messages' in raw) ||
		typeof raw.embedded_messages !== 'number' ||
		!isCount(raw.embedded_messages)
	)
		return null;

	if (
		!('embedded_pages' in raw) ||
		typeof raw.embedded_pages !== 'number' ||
		!isCount(raw.embedded_pages)
	)
		return null;

	if (
		!('queued_messages' in raw) ||
		typeof raw.queued_messages !== 'number' ||
		!isCount(raw.queued_messages)
	)
		return null;

	if (
		!('queued_pages' in raw) ||
		typeof raw.queued_pages !== 'number' ||
		!isCount(raw.queued_pages)
	)
		return null;

	return {
		embedded: raw.embedded_messages + raw.embedded_pages,
		mode: raw.mode,
		model: raw.model,
		modelFile: raw.model_file,
		queued: raw.queued_messages + raw.queued_pages,
		reason: 'reason' in raw && typeof raw.reason === 'string' ? raw.reason : '',
		waiting: 'waiting' in raw && typeof raw.waiting === 'string' ? raw.waiting : null
	};
}

/** The store's words (hybrid_args.py MISMATCH_REASON) for a model file that is not the expected one. */
const MISMATCH = 'the embedding model file does not match its checksum';

/** True when the model has to be (re)downloaded: it is not on disk, or the file there is not the expected one. */
export function modelNeedsDownload(status: HybridStatus | null): boolean {
	return status !== null && (status.modelFile === 'missing' || status.reason === MISMATCH);
}

const NUMBER = new Intl.NumberFormat('en-US');

/** The one line under the switch. `download` is the meaning-search model's download while one is queued, running or paused. */
export function hybridStatusLine(
	status: HybridStatus | null,
	download: DownloadItem | null
): string {
	if (status === null) return 'The chat store did not answer.';

	if (status.reason === MISMATCH) return 'Model file does not match: words only';

	if (status.mode === 'off') return 'Off';

	if (status.modelFile === 'missing')
		return download
			? 'Downloading the model: words only for now'
			: 'Model not downloaded: words only';

	if (status.waiting !== null) return 'Paused: Margin cannot read your list of private chats';

	if (status.queued > 0)
		return `Indexing old chats: ${NUMBER.format(status.embedded)} of ${NUMBER.format(status.embedded + status.queued)}`;

	return 'On';
}
