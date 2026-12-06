/**
 * The tutor notes (rules + progress) kept by the chatstore server, fetched once per page load.
 *
 * They go into the system message of every request. The text is read once and then held, so it is
 * identical from one request to the next: that keeps the start of the prompt the same, which is
 * what lets the model server reuse its cache. Changing the notes takes effect after a page reload.
 */
import { setEpisodesDir } from '#lib/utils/episodes-dir.ts';
import { STORE_URL } from './remote-db';

let loaded: Promise<void> | null = null;
let text = '';
let folderText = '';
let folderPath: string | null = null;

/** Resolves once the notes are loaded. A failed load is retried on the next call. */
export function ensureLearningMemory(): Promise<void> {
	loaded ??= Promise.all([
		fetch(`${STORE_URL}/api/memory`).then(async (response) => {
			if (!response.ok) throw new Error(`chat store said ${response.status}`);

			const body = (await response.json()) as { text?: string; episodesDir?: string | null };

			text = typeof body.text === 'string' ? body.text : '';
			setEpisodesDir(typeof body.episodesDir === 'string' ? body.episodesDir : null);
		}),
		// The folder the desktop app opened. A store without this endpoint just means no folder.
		fetch(`${STORE_URL}/api/workspace`)
			.then(async (response) => {
				if (!response.ok) return;

				const body = (await response.json()) as { text?: string; path?: string | null };

				folderText = typeof body.text === 'string' ? body.text : '';
				folderPath = typeof body.path === 'string' ? body.path : null;
			})
			.catch(() => {})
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
