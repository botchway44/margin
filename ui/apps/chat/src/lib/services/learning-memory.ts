/**
 * The tutor notes kept by the chatstore server: `me/` (about the person, every chat) plus ONE chat's own folder.
 *
 * They go into the system message of the request. They are fetched when a chat opens (`GET /api/memory?conv=`) and held
 * for that chat, so the text is identical from one request to the next (that keeps the start of the prompt the same,
 * which is what lets the model server reuse its cache). Another chat has its own held text, so opening it replaces the
 * notes in the next request, and no chat ever sees another chat's folder. A new chat and a compaction read them again
 * (`refreshChatMemory`); within a chat nothing changes the text. The chat's pins block is held the same way (services/pins.service.ts). Without a chat id only `me/` is read.
 */
import { setDataDir, setEpisodesDir } from '#lib/utils/episodes-dir.ts';
import { serverStore } from '#lib/stores/llama-server.svelte.ts';
import { STORE_URL } from './remote-db';
import { storeFailure, storeFetch } from './store-error';
import { ensureHeldPins, rebuildHeldPins } from './pins.service';

interface ChatMemory {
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
	scope: 'me' | 'chat' | 'parent' | 'job';
	start: number;
}

const PIECE_SCOPES = new Set<string>(['me', 'chat', 'parent', 'job']);

function isPieceScope(scope: unknown): scope is MemoryPiece['scope'] {
	return typeof scope === 'string' && PIECE_SCOPES.has(scope);
}

/** The held notes: key '' is me/ alone, any other key is a chat id. */
const memories = new Map<string, ChatMemory>();
const memoryLoads = new Map<string, Promise<void>>();
let shared: Promise<void> | null = null;
let principles = '';
let folderText = '';
let folderPath: string | null = null;
let folderBranch: string | null = null;
let folderGuides: string[] = [];

/** Reads the opened folder's description (map, project notes, the assistant's working notes). */
async function loadWorkspace(): Promise<void> {
	try {
		// A store without this endpoint just means no folder.
		const response = await fetch(`${STORE_URL}/api/workspace`);

		if (!response.ok) return;

		const body = (await response.json()) as {
			branch?: string | null;
			parts?: Array<{ file?: unknown; path?: unknown }>;
			path?: string | null;
			text?: string;
		};

		folderText = typeof body.text === 'string' ? body.text : '';
		folderPath = typeof body.path === 'string' ? body.path : null;
		folderBranch = typeof body.branch === 'string' ? body.branch : null;
		// the project files the description took in (AGENTS.md, CLAUDE.md, README.md): a part that came from a file has a path
		folderGuides = (body.parts ?? [])
			.filter((part) => typeof part.path === 'string' && typeof part.file === 'string')
			.map((part) => String(part.file));
	} catch {
		/* keep what we had */
	}
}

/**
 * Reads the folder description again. The assistant edits its working notes while it works, so a
 * new chat and a compaction start from the current notes. Called only at those moments: within a
 * chat the text stays the same from one request to the next, which keeps the server's cache valid.
 */
export function refreshWorkspace(): Promise<void> {
	return loadWorkspace();
}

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
	return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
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
		allowed?: unknown;
		aliases?: unknown;
		parts?: Array<{ cut?: unknown; end?: unknown; file?: unknown; scope?: unknown; start?: unknown }>;
	};

	memories.set(convId ?? '', {
		text: typeof body.text === 'string' ? body.text : '',
		memoryDir: typeof body.memoryDir === 'string' ? body.memoryDir : null,
		chatDir: typeof body.chatDir === 'string' ? body.chatDir : null,
		allowed: strings(body.allowed),
		aliases: strings(body.aliases),
		files: (body.parts ?? [])
			.filter((part) => typeof part.scope === 'string' && part.scope !== 'frame' && typeof part.file === 'string')
			.map((part) => `${String(part.scope)}/${String(part.file)}`),
		pieces: (body.parts ?? []).flatMap((part) =>
			isPieceScope(part.scope) && typeof part.file === 'string' && typeof part.start === 'number' && typeof part.end === 'number'
				? [{ cut: part.cut === true, end: part.end, file: part.file, scope: part.scope, start: part.start }]
				: []
		)
	});

	if (convId) setEpisodesDir(convId, typeof body.episodesDir === 'string' ? body.episodesDir : null);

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

	shared ??= Promise.all([loadWorkspace(), loadDefaults()])
		.then(() => undefined)
		.catch((error) => {
			console.warn('Workspace not loaded:', error);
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

/** A description of the folder the desktop app opened (path, map, project notes), or ''. */
export function workspaceText(): string {
	return folderText;
}

/** The opened folder's path, or null when none is open. */
export function workspacePath(): string | null {
	return folderPath;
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
	return (convId ? memories.get(convId) : undefined)?.memoryDir ?? memories.get('')?.memoryDir ?? null;
}

/** This chat's own folder (chats/<chat>: its rules.md and progress.md), or null until it is loaded. */
export function learningChatDir(convId: string): string | null {
	return memories.get(convId)?.chatDir ?? null;
}

/** The notes files this chat's prompt holds, as `me/rules.md`, `chat/progress.md` (names only). */
export function learningMemoryFiles(convId?: string): string[] {
	return (convId ? memories.get(convId) : undefined)?.files ?? memories.get('')?.files ?? [];
}

/** The opened folder's git branch (read by the store from .git/HEAD), or null. */
export function workspaceBranch(): string | null {
	return folderBranch;
}

/** The project files (AGENTS.md, CLAUDE.md, README.md) the folder description took in, by name. */
export function workspaceGuideFiles(): string[] {
	return folderGuides;
}

/** The note files this chat's prompt holds, each with its own text slice (for counting only: it is never shown) and whether it was cut to fit. */
export function learningMemoryPieces(convId?: string): Array<MemoryPiece & { text: string }> {
	const held = (convId ? memories.get(convId) : undefined) ?? memories.get('');

	return (held?.pieces ?? []).map((piece) => ({ ...piece, text: held?.text.slice(piece.start, piece.end) ?? '' }));
}
