/**
 * The tutor notes kept by the chatstore server: `me/` (about the person, every chat), the chat's own WORKSPACE (a project's notes, shared by the chats in it) and ONE chat's own folder,
 * plus the description of the folders attached to that workspace. There is no app-wide folder any more: what a request says about folders comes from the same answer, per chat.
 *
 * They go into the system message of the request. They are fetched when a chat opens (`GET /api/memory?conv=`) and held
 * for that chat, so the text is identical from one request to the next (that keeps the start of the prompt the same,
 * which is what lets the model server reuse its cache). Another chat has its own held text, so opening it replaces the
 * notes in the next request, and no chat ever sees another chat's folder or another workspace. A new chat and a compaction read them again
 * (`refreshChatMemory`); within a chat nothing changes the text. The chat's pins block is held the same way (services/pins.service.ts). Without a chat id only `me/` is read.
 */
import { ensureHeldPins, rebuildHeldPins } from './pins.service';
import { STORE_URL } from './remote-db';
import { storeFailure, storeFetch } from './store-error';
import { serverStore } from '#lib/stores/llama-server.svelte.ts';
import { setDataDir, setEpisodesDir } from '#lib/utils/episodes-dir.ts';

/** One folder attached to the chat's workspace (or the chat's own `cwd`), as the store describes it. */
export interface HeldFolder {
	access: string;
	/** Git branch, read by the store ('always' folders only). */
	branch: string | null;
	/** The project's own files the description took in (AGENTS.md, CLAUDE.md, README.md). */
	guides: string[];
	label: string;
	path: string;
}

interface ChatMemory {
	/** The description of this chat's folders, as it goes into the request ('' when it has none). */
	folderText: string;
	folders: HeldFolder[];
	/** True when the chat's workspace is a project (it has notes of its own and its share of the notes budget). */
	project: boolean;
	text: string;
	/** The folder with the person's own notes (me/), where the assistant edits them. */
	memoryDir: string | null;
	/** This chat's own folder (in its workspace), where its own rules and progress are. */
	chatDir: string | null;
	/** What this chat's file tools may reach inside the store's folder, as the store's folder guard lists it (me/, its folder, its workspace's notes). The page builds no such path itself. */
	allowed: string[];
	/** The other names the store's folder answers to (the old name is a link to it). */
	aliases: string[];
	/** The files the text is made of, as `me/rules.md` (the store's `parts`, without the intro). */
	files: string[];
	/** The same files with where each sits in `text` (the store's offsets), so a file's own size can be counted from the text already held. */
	pieces: MemoryPiece[];
}

/** One note file inside the held text. `scope` is where the store read it from. */
export interface MemoryPiece {
	cut: boolean;
	end: number;
	file: string;
	scope: 'me' | 'workspace' | 'chat' | 'parent' | 'job';
	start: number;
}

const PIECE_SCOPES = new Set<string>(['me', 'workspace', 'chat', 'parent', 'job']);

function isPieceScope(scope: unknown): scope is MemoryPiece['scope'] {
	return typeof scope === 'string' && PIECE_SCOPES.has(scope);
}

/** The held notes: key '' is me/ alone, any other key is a chat id. */
const memories = new Map<string, ChatMemory>();
const memoryLoads = new Map<string, Promise<void>>();

let shared: Promise<void> | null = null;
let principles = '';

/** Reads the built-in default principles from the store (one source: store/src/chatstore/principles.py). */
async function loadDefaults(): Promise<void> {
	try {
		// An older store has no such endpoint: then there is simply no default.
		const response = await fetch(`${STORE_URL}/api/defaults`);

		if (!response.ok) return;

		const body = (await response.json()) as { principles?: string };

		principles = typeof body.principles === 'string' ? body.principles.trim() : '';
	} catch {
		/* keep what we had */
	}
}

/** The built-in default principles, sent as the system message until the person writes their own. '' if not loaded. */
export function defaultPrinciplesText(): string {
	return principles;
}

function strings(value: unknown): string[] {
	return Array.isArray(value)
		? value.filter((item): item is string => typeof item === 'string')
		: [];
}

function heldFolders(value: unknown): HeldFolder[] {
	if (!Array.isArray(value)) return [];

	return value.flatMap((item: unknown) => {
		if (typeof item !== 'object' || item === null) return [];

		// the store names a folder under `folder` (memory_folders.py); `label` is the older spelling
		const { access, branch, folder, guides, label, path } = item as Record<string, unknown>;
		const name = typeof label === 'string' ? label : folder;

		return typeof path === 'string' && typeof name === 'string'
			? [
					{
						access: typeof access === 'string' ? access : 'ask',
						branch: typeof branch === 'string' ? branch : null,
						guides: strings(guides),
						label: name,
						path
					}
				]
			: [];
	});
}

async function fetchChatMemory(convId: string | undefined): Promise<void> {
	// The store lets the notes use 12% of the window (store/src/chatstore/limits.py), so it is told how big the window is.
	const window = serverStore.contextSize;
	const query = [
		convId ? `conv=${encodeURIComponent(convId)}` : '',
		window ? `window=${Math.floor(window)}` : ''
	]
		.filter(Boolean)
		.join('&');
	const response = await storeFetch(`${STORE_URL}/api/memory${query ? `?${query}` : ''}`);

	if (!response.ok) throw await storeFailure(response);

	const body = (await response.json()) as {
		text?: string;
		episodesDir?: string | null;
		memoryDir?: string | null;
		chatDir?: string | null;
		dataDir?: string | null;
		folders?: unknown;
		folderText?: unknown;
		project?: unknown;
		allowed?: unknown;
		aliases?: unknown;
		parts?: Array<{
			cut?: unknown;
			end?: unknown;
			file?: unknown;
			scope?: unknown;
			start?: unknown;
		}>;
	};

	memories.set(convId ?? '', {
		aliases: strings(body.aliases),
		allowed: strings(body.allowed),
		chatDir: typeof body.chatDir === 'string' ? body.chatDir : null,
		files: (body.parts ?? [])
			.filter(
				(part) =>
					typeof part.scope === 'string' && part.scope !== 'frame' && typeof part.file === 'string'
			)
			.map((part) => `${String(part.scope)}/${String(part.file)}`),
		folders: heldFolders(body.folders),
		folderText: typeof body.folderText === 'string' ? body.folderText : '',
		memoryDir: typeof body.memoryDir === 'string' ? body.memoryDir : null,
		pieces: (body.parts ?? []).flatMap((part) =>
			isPieceScope(part.scope) &&
			typeof part.file === 'string' &&
			typeof part.start === 'number' &&
			typeof part.end === 'number'
				? [
						{
							cut: part.cut === true,
							end: part.end,
							file: part.file,
							scope: part.scope,
							start: part.start
						}
					]
				: []
		),
		project: body.project === true,
		text: typeof body.text === 'string' ? body.text : ''
	});

	if (convId)
		setEpisodesDir(convId, typeof body.episodesDir === 'string' ? body.episodesDir : null);

	if (typeof body.dataDir === 'string') setDataDir(body.dataDir);
}

/** Resolves once the notes for this chat (or me/ alone) are loaded. A failed load is retried on the next call. */
export function ensureLearningMemory(convId?: string): Promise<void> {
	const key = convId ?? '';

	let load = memoryLoads.get(key);

	if (!load) {
		load = fetchChatMemory(convId).catch((error) => {
			console.warn('Learning notes not loaded:', error);
			memoryLoads.delete(key);
		});
		memoryLoads.set(key, load);
	}

	shared ??= loadDefaults()
		.then(() => undefined)
		.catch((error) => {
			console.warn('Defaults not loaded:', error);
			shared = null;
		});

	// the chat's pins block is held with its notes: built once, the same bytes on every request
	const pins = convId ? ensureHeldPins(convId) : Promise.resolve();

	return Promise.all([load, shared, pins]).then(() => undefined);
}

/** Reads this chat's notes again: a new chat and a compaction start from the current files. Not called between them. */
export function refreshChatMemory(convId: string): Promise<void> {
	memoryLoads.delete(convId);

	// the pins block is rebuilt here too: the pin changes told as deltas since the last block are folded into it
	return Promise.all([ensureLearningMemory(convId), rebuildHeldPins(convId)]).then(() => undefined);
}

/** The notes as text for the system message: me/ plus this chat's folder. Empty if there are none or they are not loaded. */
export function learningMemoryText(convId?: string): string {
	return (convId ? memories.get(convId) : undefined)?.text ?? memories.get('')?.text ?? '';
}

/**
 * The description of the folders attached to THIS chat's workspace (path, map, the project's own AGENTS.md / CLAUDE.md / README.md), or ''. It is held with the
 * chat's notes, so the same bytes go in every request; another chat's folders are never in it.
 */
export function learningFolderText(convId?: string): string {
	return (convId ? memories.get(convId) : undefined)?.folderText ?? '';
}

/** The folders of this chat's workspace as the store described them, first-attached first. */
export function learningFolders(convId?: string): HeldFolder[] {
	return (convId ? memories.get(convId) : undefined)?.folders ?? [];
}

/**
 * What this chat's file tools may reach inside the store's folder, as the store says it (the same list its folder guard uses), and the
 * other names that folder answers to. Empty `allowed` when the store has not said yet: then nothing inside the store's folder is let through.
 */
export function learningPrivateScope(convId: string): { aliases: string[]; allowed: string[] } {
	const held = memories.get(convId);

	return { aliases: held?.aliases ?? [], allowed: held?.allowed ?? [] };
}

/** The folder with the person's own notes (me/: rules.md, progress.md, notes.md), or null. */
export function learningMemoryDir(convId?: string): string | null {
	return (
		(convId ? memories.get(convId) : undefined)?.memoryDir ?? memories.get('')?.memoryDir ?? null
	);
}

/** This chat's own folder (chats/<chat>: its rules.md and progress.md), or null until it is loaded. */
export function learningChatDir(convId: string): string | null {
	return memories.get(convId)?.chatDir ?? null;
}

/** The notes files this chat's prompt holds, as `me/rules.md`, `chat/progress.md` (names only). */
export function learningMemoryFiles(convId?: string): string[] {
	return (convId ? memories.get(convId) : undefined)?.files ?? memories.get('')?.files ?? [];
}

/** The note files this chat's prompt holds, each with its own text slice (for counting only: it is never shown) and whether it was cut to fit. */
export function learningMemoryPieces(convId?: string): Array<MemoryPiece & { text: string }> {
	const held = (convId ? memories.get(convId) : undefined) ?? memories.get('');

	return (held?.pieces ?? []).map((piece) => ({
		...piece,
		text: held?.text.slice(piece.start, piece.end) ?? ''
	}));
}
