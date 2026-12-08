/**
 * The tutor notes (rules + progress) kept by the chatstore server, fetched once per page load.
 *
 * They go into the system message of every request. The text is read once and then held, so it is
 * identical from one request to the next: that keeps the start of the prompt the same, which is
 * what lets the model server reuse its cache. Changing the notes takes effect after a page reload.
 */
import { setEpisodesDir } from '#lib/utils/episodes-dir.ts';
import { STORE_URL } from './remote-db';
import { storeFailure, storeFetch } from './store-error';

let loaded: Promise<void> | null = null;
let text = '';
let principles = '';
let folderText = '';
let folderPath: string | null = null;
let folderNotesDir: string | null = null;
let notesMemoryDir: string | null = null;

/** Reads the opened folder's description (map, project notes, the assistant's working notes). */
async function loadWorkspace(): Promise<void> {
	try {
		// A store without this endpoint just means no folder.
		const response = await fetch(`${STORE_URL}/api/workspace`);

		if (!response.ok) return;

		const body = (await response.json()) as {
			notesDir?: string | null;
			path?: string | null;
			text?: string;
		};

		folderNotesDir = typeof body.notesDir === 'string' ? body.notesDir : null;
		folderText = typeof body.text === 'string' ? body.text : '';
		folderPath = typeof body.path === 'string' ? body.path : null;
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

/** Resolves once the notes are loaded. A failed load is retried on the next call. */
export function ensureLearningMemory(): Promise<void> {
	loaded ??= Promise.all([
		storeFetch(`${STORE_URL}/api/memory`).then(async (response) => {
			if (!response.ok) throw await storeFailure(response);

			const body = (await response.json()) as {
				text?: string;
				episodesDir?: string | null;
				memoryDir?: string | null;
			};

			text = typeof body.text === 'string' ? body.text : '';
			setEpisodesDir(typeof body.episodesDir === 'string' ? body.episodesDir : null);
			notesMemoryDir = typeof body.memoryDir === 'string' ? body.memoryDir : null;
		}),
		loadWorkspace(),
		loadDefaults()
	])
		.then(() => undefined)
		.catch((error) => {
			console.warn('Learning notes not loaded:', error);
			loaded = null;
		});

	return loaded;
}

/** The notes as text for the system message, empty if there are none or they are not loaded. */
export function learningMemoryText(): string {
	return text;
}

/** A description of the folder the desktop app opened (path, map, project notes), or ''. */
export function workspaceText(): string {
	return folderText;
}

/** The opened folder's path, or null when none is open. */
export function workspacePath(): string | null {
	return folderPath;
}

/** The assistant's own working-notes folder for the opened folder (it may write there freely). */
export function workspaceNotesDir(): string | null {
	return folderNotesDir;
}

/** The folder with the user's learning notes (rules.md, progress.md), or null. */
export function learningMemoryDir(): string | null {
	return notesMemoryDir;
}
