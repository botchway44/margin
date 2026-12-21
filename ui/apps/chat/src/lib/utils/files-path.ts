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

/** The most pieces the store takes in one path (versions.MAX_DEPTH), and the longest piece in bytes (versions.MAX_PART). */
const MAX_DEPTH = 32;
const MAX_PIECE_BYTES = 255;
/** the same folding the store compares private names with (jobguard._fold: NFD, then case-folded) */
const fold = (name: string): string => name.normalize('NFD').toLowerCase();
/** the store's own history folder (versions.HISTORY): the one dot name an attached folder refuses */
const HISTORY_NAME = '.versions';
/**
 * The app's own names at the top of a chat's folder, folded (chatdirs.OWN_NAMES without `work`, which is the chat's own). The store refuses to list or open them,
 * and so does a temp or set-aside copy of the ones that are files (`rules.md.tmp`) and any `pins.*`. Kept in step with store/src/chatstore/files_page.py `_top_ok`.
 */
const OWN_TOP = ['.versions', 'work', 'rules.md', 'progress.md', 'notes.md', 'notes.jsonl', 'notes.history.jsonl', 'chat.md', 'notebook', 'episodes', 'jobs', 'runs', 'history', 'pins.jsonl', 'pins.older.jsonl', 'board.excalidraw', 'board.excalidraw.bad', 'board.excalidraw.tmp'];
const OWN_TOP_FILE_PREFIXES = OWN_TOP.filter((n) => n.includes('.') && !n.startsWith('.')).map((n) => `${n}.`);

function topOk(name: string): boolean {
	const folded = fold(name);

	// `work` exactly: `Work` folds to an own name and is refused, as the store does
	return name === ROOT || !(OWN_TOP.includes(folded) || folded.startsWith('pins.') || OWN_TOP_FILE_PREFIXES.some((p) => folded.startsWith(p)));
}

/**
 * A path the store would take (store chat_artifacts.checked_parts, the one fence for listing and opening): no empty, `.` or `..` piece, no piece that starts with a dot
 * (so no history folder either), no control character, at most MAX_PATH long, MAX_DEPTH deep, 255 bytes a piece, and a first piece that is `work` or not one of the app's own
 * names. `""` is allowed (Earlier files). A path this refuses is never sent or remembered; the store has the last word (its 400 is "go to the top").
 */
export function pathOk(path: string): boolean {
	return shapeOk(path, false) && (path === '' || topOk(path.split('/')[0]));
}

/**
 * The shape every store path must have (no empty or control piece; length, depth and piece caps). In a chat's own folder (`dots` false) a piece may not start with a dot; inside an attached folder
 * (`dots` true) dot names such as `.git` and `.env` are ordinary, only `.`, `..` and the history folder are refused (store versions.parts_of). `""` is allowed.
 */
function shapeOk(path: string, dots: boolean): boolean {
	if (path.length > MAX_PATH) return false;

	if (path === '') return true;

	// eslint-disable-next-line no-control-regex
	if (/[\u0000-\u001f\u007f]/.test(path)) return false;

	const pieces = path.split('/');
	const encoder = new TextEncoder();

	if (pieces.length > MAX_DEPTH) return false;

	return pieces.every((piece) => piece !== '' && (dots ? piece !== '.' && piece !== '..' && fold(piece) !== HISTORY_NAME : !piece.startsWith('.')) && encoder.encode(piece).length <= MAX_PIECE_BYTES);
}

/** A path inside an attached folder (store chat_roots.checked_rel): the same shape as a chat's, but the app's own names are ordinary names there. `""` is the folder's top. */
export function rootPathOk(path: string): boolean {
	return shapeOk(path, true);
}

/** Which folder the Files browser is looking at: the home screen (every folder of the chat), the chat's own work folder (`chat`), or an attached folder by its key. */
export const HOME = 'home';
export const OWN_ROOT = 'chat';
const KEY_SHAPE = /^[0-9a-f]{16}$/;

export function keyOk(key: string): boolean {
	return KEY_SHAPE.test(key);
}

/** The folder above inside an attached folder; `""` (its top) has none. */
export function rootParentOf(path: string): string {
	const at = path.lastIndexOf('/');

	return at === -1 ? '' : path.slice(0, at);
}

export interface Spot {
	root: string;
	path: string;
}

/** The place the browser was left, as the one string the side panel keeps per chat: a chat folder as its plain path (as before; `@here/<path>` when its top piece starts with `@`), `@root/<key>[/<path>]`, or `@home`. */
export function spotText(root: string, path: string): string {
	if (root === HOME) return '@home';

	// a chat folder whose top piece starts with `@` (it could read back as `@home` or `@root/...`) is kept as `@here/<path>`
	return root === OWN_ROOT ? (path.startsWith('@') ? `@here/${path}` : path) : path === '' ? `@root/${root}` : `@root/${root}/${path}`;
}

/** The place a kept string names, or null when it is damaged or hostile (a path the store would refuse, a key that is not 16 hex characters). */
export function spotOf(text: string): Spot | null {
	if (text === '@home') return { path: '', root: HOME };

	if (text.startsWith('@here/')) {
		const inner = text.slice('@here/'.length);

		return inner.startsWith('@') && pathOk(inner) ? { path: inner, root: OWN_ROOT } : null;
	}

	if (!text.startsWith('@root/')) return pathOk(text) ? { path: text, root: OWN_ROOT } : null;

	const [key = '', ...rest] = text.slice('@root/'.length).split('/');
	const path = rest.join('/');

	return keyOk(key) && rootPathOk(path) ? { path, root: key } : null;
}

/** Characters with no width or that change the direction of the text around them: shown as `<U+200B>` so two names never look alike, and a name cannot reverse what follows it. */
 
const INVISIBLE = /[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

/** A name as the person reads it: the invisible and direction-changing characters are written out. */
export function displayName(name: string): string {
	return name.replace(INVISIBLE, (c) => `<U+${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}>`);
}

const LABEL_NAME_MAX = 60;

/** The accessible name of a row's Show in Finder button: "Show report.md in Finder" (a folder: "Show folder docs in Finder"). The name is model-made text, so it is shown the way the row shows it (invisible and direction characters written out) and cut to a sane length. */
export function revealLabel(name: string, kind: 'file' | 'folder'): string {
	// cut the ORIGINAL name by whole characters (code points), then write the invisible ones out: a `<U+202E>` escape or an emoji pair is never split
	const letters = Array.from(name);
	const short = displayName(letters.length > LABEL_NAME_MAX ? `${letters.slice(0, LABEL_NAME_MAX - 1).join('')}…` : name);

	return kind === 'folder' ? `Show folder ${short} in Finder` : `Show ${short} in Finder`;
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

/** The crumb that goes back to the list of every folder of the chat ("This chat"); never a path the store would take, so it cannot be mistaken for one. */
export const HOME_CRUMB = '@home';

/**
 * The path bar's pieces for the folder on screen. Once the chat has attached folders the bar starts at "This chat" (the list of them), then the folder's own name ("Made in this chat", or the attached
 * folder's label), then the folders below it. A chat with no attached folder keeps the bar it always had.
 */
export function barPieces(root: string, path: string, rootLabel: string, hasHome: boolean): Crumb[] {
	if (root === HOME) return [{ label: 'This chat', path: HOME_CRUMB }];

	if (root === OWN_ROOT) {
		const own = crumbs(path);

		return hasHome ? [{ label: 'This chat', path: HOME_CRUMB }, { label: 'Made in this chat', path: ROOT }, ...own.slice(1)] : own;
	}

	const pieces = path === '' ? [] : path.split('/');

	return [{ label: 'This chat', path: HOME_CRUMB }, { label: rootLabel, path: '' }, ...pieces.map((piece, n) => ({ label: piece, path: pieces.slice(0, n + 1).join('/') }))];
}

/** What an empty "Made in this chat" says: true whether or not attached folders hold files (it is only about what the chat itself made). */
export function emptyOwnWords(hasHome: boolean): string {
	return hasHome ? 'Nothing made in this chat yet. What I make or download here shows up here.' : 'Nothing in this chat yet. What I make or download here shows up here.';
}

/** Why an attached folder has no way in, in plain words (the store says `missing`, `notfolder` or `unreadable`). */
export function folderProblem(status: string): string {
	return status === 'notfolder' ? 'This is not a folder any more.' : status === 'unreadable' ? 'This folder cannot be read.' : 'This folder is not there any more.';
}
