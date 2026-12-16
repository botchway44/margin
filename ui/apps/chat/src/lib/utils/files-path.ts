/**
 * The folder paths of the Files browser, as plain strings inside a chat's own folder (never a machine path): `work` is where the model works and
 * where the browser starts ("This chat"); `""` is the top of the chat folder ("Earlier files": what an older chat kept there); anything else is a
 * folder below one of those. Pure, so the breadcrumb, the parent and the check of a remembered path are tested alone.
 */

export const ROOT = 'work';
export const EARLIER = '';
export const MAX_PATH = 1024;

export interface Crumb {
	/** the piece's words */
	label: string;
	/** the folder it goes to */
	path: string;
}

/** A path the store would take: no empty, `.` or `..` piece, no leading `/`, no control character, at most MAX_PATH long. `""` is allowed (Earlier files). */
export function pathOk(path: string): boolean {
	if (path.length > MAX_PATH) return false;

	if (path === '') return true;

	// eslint-disable-next-line no-control-regex
	if (/[\u0000-\u001f\u007f\\]/.test(path)) return false;

	return path.split('/').every((piece) => piece !== '' && piece !== '.' && piece !== '..');
}

export function isRoot(path: string): boolean {
	return path === ROOT;
}

/** The folder above, never above `work` (the browser's top). Earlier files sit beside `work`, so their parent is `work` too. */
export function parentOf(path: string): string {
	if (path === ROOT || path === EARLIER) return ROOT;

	const at = path.lastIndexOf('/');

	// the pieces of a path under `work` stop at `work`; any other path stops at the top of the chat folder (Earlier files)
	return at === -1 ? EARLIER : path.slice(0, at);
}

/** The path bar's pieces, from "This chat" to the folder on screen. */
export function crumbs(path: string): Crumb[] {
	const out: Crumb[] = [{ label: 'This chat', path: ROOT }];

	if (path === ROOT) return out;

	const pieces = path === EARLIER ? [] : path.split('/');
	// a path under `work` is a folder of the chat; any other is below Earlier files
	const under = pieces[0] === ROOT;

	if (!under) out.push({ label: 'Earlier files', path: EARLIER });

	pieces.forEach((piece, n) => {
		if (under && n === 0) return;

		out.push({ label: piece, path: pieces.slice(0, n + 1).join('/') });
	});

	return out;
}

/** The name of the folder on screen (the Up button's neighbour below 1024 px). */
export function folderName(path: string): string {
	return crumbs(path).at(-1)?.label ?? 'This chat';
}
