/**
 * The models installed on this Mac, as the chat store lists them (GET /api/models, store/src/chatstore/models_routes.py, docs/plans/change-model.md 3.5 and 3.9).
 * The page never reads a file or decides fit itself: the store says which model is running, which entries exist and which fit band each one is in.
 * Every answer is checked here; a field it cannot read leaves the entry out, never half of it.
 */

export type FitBand = 'good' | 'tight' | 'too-big';
export type ModelSource = 'catalog' | 'own' | 'found';

export interface InstalledModel {
	id: string;
	label: string;
	source: ModelSource;
	/** the shard names in order; shard 1 is the model file */
	files: string[];
	bytes: number;
	/** the store's fit band for this Mac, or null when it could not read the memory */
	band: FitBand | null;
	/** the drafter makes replies faster; vision lets the model read pictures */
	hasDrafter: boolean;
	hasVision: boolean;
	/** server.env names this model for the next start (so it must not be deleted either) */
	next: boolean;
	/** a downloaded model passed its checksum (an own or found file has none: the store decides what it will switch to) */
	verified: boolean;
}

export interface ActiveModel {
	/** the manifest entry that is running, or null when run.sh loaded a file the manifest does not list */
	id: string | null;
	model: string;
	/** true when the person chose it (MODEL_FILE is set); false when Margin picked the first file it found */
	chosen: boolean;
}

export interface InstalledModels {
	active: ActiveModel | null;
	installed: InstalledModel[];
	/** the one global summary model: its file name and whether the file is still there */
	summary: { file: string; present: boolean } | null;
}

const SOURCES: readonly string[] = ['catalog', 'own', 'found'];
const BANDS: readonly string[] = ['good', 'tight', 'too-big'];

function isSource(value: string): value is ModelSource {
	return SOURCES.includes(value);
}

function isBand(value: string): value is FitBand {
	return BANDS.includes(value);
}

function parseEntry(raw: object): InstalledModel | null {
	if (!('id' in raw) || typeof raw.id !== 'string' || raw.id === '') return null;

	if (!('label' in raw) || typeof raw.label !== 'string') return null;

	if (!('source' in raw) || typeof raw.source !== 'string' || !isSource(raw.source)) return null;

	if (!('files' in raw) || !Array.isArray(raw.files)) return null;

	const files: string[] = raw.files.filter((f): f is string => typeof f === 'string');

	if (files.length === 0 || files.length !== raw.files.length) return null;

	const bytes = 'bytes' in raw && typeof raw.bytes === 'number' ? raw.bytes : 0;
	const band = 'band' in raw && typeof raw.band === 'string' && isBand(raw.band) ? raw.band : null;

	return {
		band,
		bytes,
		files,
		hasDrafter: 'drafter' in raw && typeof raw.drafter === 'object' && raw.drafter !== null,
		hasVision: 'vision' in raw && typeof raw.vision === 'object' && raw.vision !== null,
		id: raw.id,
		label: raw.label,
		next: 'next' in raw && raw.next === true,
		source: raw.source,
		verified: 'verified' in raw && raw.verified === true
	};
}

function parseActive(raw: object | null): ActiveModel | null {
	if (raw === null || !('model' in raw) || typeof raw.model !== 'string') return null;

	return {
		chosen: 'chosen' in raw && raw.chosen === true,
		id: 'id' in raw && typeof raw.id === 'string' ? raw.id : null,
		model: raw.model
	};
}

/** The store's answer, or null when it is not the shape this page reads. */
export function parseInstalledModels(raw: object | null): InstalledModels | null {
	if (raw === null || !('installed' in raw) || !Array.isArray(raw.installed)) return null;

	const installed: InstalledModel[] = [];

	for (const item of raw.installed) {
		if (typeof item !== 'object' || item === null) continue;

		const entry = parseEntry(item);

		if (entry) installed.push(entry);
	}

	const summaryRaw = 'summary' in raw && typeof raw.summary === 'object' ? raw.summary : null;
	const summary =
		summaryRaw !== null && 'file' in summaryRaw && typeof summaryRaw.file === 'string'
			? { file: summaryRaw.file, present: 'present' in summaryRaw && summaryRaw.present === true }
			: null;

	return {
		active: parseActive('active' in raw && typeof raw.active === 'object' ? raw.active : null),
		installed,
		summary
	};
}

/** Decimal gigabytes, the way the catalog and Hugging Face count them: "32.9 GB", "850 MB". */
export function sizeText(bytes: number): string {
	if (bytes >= 1_000_000_000) return `${(bytes / 1_000_000_000).toFixed(1)} GB`;

	if (bytes >= 1_000_000) return `${Math.round(bytes / 1_000_000)} MB`;

	return `${Math.max(0, Math.round(bytes / 1000))} KB`;
}

export const IN_USE_WORDS = 'In use';

/** One short line: how the model fits this Mac. A model the store could not rate says nothing, never a guess. */
export function fitWords(band: FitBand | null): string {
	if (band === 'good') return 'Fits this Mac';

	if (band === 'tight') return 'Tight: replies may be slow';

	if (band === 'too-big') return 'Needs more memory than this Mac has';

	return '';
}

export function sourceWords(source: ModelSource): string {
	if (source === 'own') return 'Your own file';

	if (source === 'found') return 'Found on this Mac';

	return '';
}

/** The row's one line: size, then the fit, then where it came from. */
export function modelLine(model: InstalledModel): string {
	return [sizeText(model.bytes), fitWords(model.band), sourceWords(model.source)].filter((part) => part !== '').join(' · ');
}

/** What the model brings besides chat, in the person's words. */
export function extrasWords(model: InstalledModel): string[] {
	const words: string[] = [];

	if (model.hasVision) words.push('Can read pictures');

	if (model.hasDrafter) words.push('Faster replies (has a drafter)');

	return words;
}

export function isActive(model: InstalledModel, active: ActiveModel | null): boolean {
	return active !== null && active.id === model.id;
}

/** Why Delete is not offered for the model in use: one sentence, never a bare disabled button. */
export const DELETE_ACTIVE_WORDS = 'This is the model Margin is using. Switch to another one first.';

/** Why Delete is not offered for the model Margin will start next (server.env names it). */
export const DELETE_DOWNLOADING_WORDS = 'This model is downloading. Cancel the download in Models first.';
export const DELETE_NEXT_WORDS = 'Margin will start this model the next time it opens. Choose another model first.';

/** The line after a delete: a model that was downloaded frees its space; your own file is never touched, so there is nothing freed to say. */
export function deletedWords(model: InstalledModel, freedBytes: number): string {
	if (model.source !== 'catalog' || freedBytes === 0) return `Deleted ${model.label}. Your file stays where it is.`;

	return `Deleted ${model.label}. Freed ${sizeText(freedBytes)}.`;
}

/** What the confirm says: your own file is never deleted, only the link to it. */
export function deleteConfirmWords(model: InstalledModel): string {
	if (model.source === 'catalog') return `This frees ${sizeText(model.bytes)} on this Mac.`;

	return `This removes ${model.label} from Margin's list and keeps your file where it is. Nothing is deleted from your disk.`;
}

/** The notice for a model Margin picked by itself, or null when there is none to mention. */
export function foundModelNotice(data: InstalledModels | null): { label: string } | null {
	if (!data?.active || data.active.chosen) return null;

	const entry = data.installed.find((m) => m.id === data.active?.id);

	return entry && entry.source === 'found' ? { label: entry.label } : null;
}

/** Configure's "Speed-up drafter" control for a running model that has none. */
export const NO_DRAFTER_WORDS = 'This model has no drafter';

/**
 * True when the model that is running is one Margin knows has NO drafter: a catalog model whose entry lists none, or a file the person brought (never paired with one). The
 * manifest says it, never the DRAFTER switch itself (an "off" drafter also starts without one). A model Margin only found (its neighbours were searched, and an unrecorded one may
 * have one) and a model the store has no record of never lock the control.
 */
export function hasNoDrafter(data: InstalledModels | null): boolean {
	const id = data?.active?.id;

	if (!data || !id) return false;

	const entry = data.installed.find((m) => m.id === id);

	return entry !== undefined && entry.source !== 'found' && !entry.hasDrafter;
}

/** The name of the model that is running now, for a person to read: the manifest label, else the file name without folder, shard suffix and `.gguf`. */
export function runningModelName(data: InstalledModels | null): string {
	const active = data?.active;

	if (!data || !active) return 'Chat model';

	const entry = active.id === null ? undefined : data.installed.find((m) => m.id === active.id);

	if (entry) return entry.label;

	const stem = active.model.split('/').pop()?.replace(/\.gguf$/i, '').replace(/-\d{5}-of-\d{5}$/, '') ?? '';

	return stem === '' ? 'Chat model' : stem;
}

/** The Systems "Chat model" row's second line: name, context size, cache type and port. */
export function modelSubtitle(name: string, contextTokens: number, cacheType: string): string {
	return `${name} · ${contextTokens / 1024}K context · KV ${cacheType} · :8123`;
}
