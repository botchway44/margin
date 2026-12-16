/**
 * Show in Finder (docs/plans/files-browser.md, C-421 slice 3): the page asks the desktop app to select a chat's file or folder in Finder. It sends the CHAT'S ID and a path
 * RELATIVE to the chat's folder (taken from the `@chat/<id>/<rel>` id the row already holds), never a machine path: the store finds the place, and the desktop app checks it
 * again and only reveals it (desktop/reveal.js). Without the desktop app (a plain browser) there is no bridge and no button.
 */
import { flag, text } from './json-fields';

/** the chat ids the store takes (chatdirs.SAFE_ID) */
const OPEN_ID = /^@chat\/([A-Za-z0-9_-]{1,80})\/(.+)$/;
const MAX_PATH = 1024;

/** Is Show in Finder offered here? Only in the desktop app, whose chat page carries the bridge. */
export function canReveal(): boolean {
	return typeof window !== 'undefined' && typeof window.desktop?.files?.reveal === 'function';
}

/** The chat and the path inside its folder of a `@chat/<id>/<rel>` id, or null (a sandbox path, an empty or too long path, anything else). */
export function revealTarget(open: string): { chat: string; path: string } | null {
	const match = OPEN_ID.exec(open);

	return match && match[2].length <= MAX_PATH ? { chat: match[1], path: match[2] } : null;
}

/** Can this id get a Show in Finder button here? */
export function revealable(open: string): boolean {
	return canReveal() && revealTarget(open) !== null;
}

const FAILED = 'That could not be shown in Finder.';

/** Shows the item in Finder. null when it worked, else one plain line (the desktop app's own words: "That file is not there any more."). Never throws. */
export async function revealInFinder(open: string): Promise<string | null> {
	const target = revealTarget(open);
	const reveal = typeof window === 'undefined' ? undefined : window.desktop?.files?.reveal;

	if (!target || !reveal) return FAILED;

	try {
		const answer = await reveal(target.chat, target.path);

		return flag(answer, 'ok') ? null : (text(answer, 'error') ?? FAILED);
	} catch {
		return FAILED;
	}
}
