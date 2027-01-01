/**
 * The state of the Files tab's folder browser (docs/plans/files-browser.md, slice 2): which chat, which folder, whether package noise is shown, and
 * the last answer for that folder. The chat is captured once per read, with a sequence number, exactly as panel-home does: an answer for another
 * chat, another folder, another switch setting or an older read is dropped, never shown (a slow answer must not put the last chat's folder on screen).
 *
 * C-497: the browser looks at one folder of the chat at a time: `root` is `home` (the list of every folder the chat works in), `chat` ("Made in this chat", the default) or the key
 * of an attached folder, whose levels are read one at a time with paths inside it (`""` is its top). A key the store no longer knows (taken off the project) shows `detached`
 * ("this folder is not attached any more"), never a crash.
 *
 * The current folder is kept per chat by the side panel (`folder` in the chat's panel record): `onmove` tells it, `restore` takes it back, and nothing is
 * read before it was taken back (so a remembered folder never flashes the top first). "Show hidden" is off for every chat that comes on screen.
 */
import { HOME, isRoot, OWN_ROOT, parentOf, pathOk, ROOT, rootParentOf, rootPathOk, spotOf, spotText } from './files-path.ts';
import { appStorage } from '#lib/services/app-storage.ts';
import { type ChatAttachment, loadChatAttachments } from '#lib/services/chat-attachments.service.ts';
import { type ChatDir, loadChatDir } from '#lib/services/chat-dir.service.ts';
import { type ChatRoots, loadChatRoots, loadRootDir } from '#lib/services/chat-roots.service.ts';

export type FilesView = 'folders' | 'recent';

/** Where the focus goes once the next folder is shown, after the PERSON moved (never after a quiet read): `rel` is a row's folder path (the one just left), or null for the first row. A distinct object, so `rel: ''` (Earlier files) is not "the first row". */
export interface FocusTarget {
	rel: string | null;
}

/** which view the Files tab opened on last: one setting for the whole app, not one per chat */
export const FILES_VIEW_KEY = 'Margin.filesView';

function savedView(): FilesView {
	return appStorage.getItem(FILES_VIEW_KEY) === 'recent' ? 'recent' : 'folders';
}

export class FilesBrowser {
	chat = $state<string | null>(null);
	/** the attached folder on screen is not attached to this chat any more (or is not there): say so, and offer the way out */
	detached = $state(false);
	/** the last answer for `path`; null until it comes (the skeleton shows) */
	dir = $state<ChatDir | null>(null);
	/** the files dropped into this chat (with the folder each came from), for "Dropped into this chat"; null until read, and left as it was when the store did not answer */
	drops = $state<ChatAttachment[] | null>(null);
	failed = $state(false);
	/** the folder the person was in is gone: the one above it is shown, with a line saying so */
	gone = $state(false);
	hidden = $state(false);
	/** how many noise entries the folder `path` held when they were hidden: the switch reads "Show hidden (N)" even while they are shown */
	hiddenSeen = $state<{ path: string; count: number } | null>(null);
	/** called after the person moved: the side panel keeps the folder for this chat */
	onmove: ((chat: string, path: string) => void) | null = null;
	path = $state(ROOT);
	/** where to put the focus once the next answer is shown; null leaves the focus alone (set only by a move the person made) */
	refocus = $state<FocusTarget | null>(null);
	/** the remembered folder was taken back, so reading may begin */
	restored = $state(false);
	/** the folder the person is in: `home`, `chat` or an attached folder's key */
	root = $state<string>(OWN_ROOT);
	/** the answer for `home`; null until it comes */
	roots = $state<ChatRoots | null>(null);
	/** the last "Show hidden" change could not be read: the switch stays as it was, and says so */
	switchFailed = $state(false);

	view = $state<FilesView>(savedView());

	private reads = 0;

	/** the chat has folders besides its own (attached ones, or a working folder outside it) or files dropped into it: "This chat" is a list of them, and the path bar starts there. Known once the list was read. */
	get hasHome(): boolean {
		return (this.roots?.roots.some((r) => !r.own) ?? false) || (this.drops?.length ?? 0) > 0;
	}

	/** The label of the attached folder on screen (its key), for the path bar. */
	get rootLabel(): string {
		return this.roots?.roots.find((r) => r.key === this.root)?.label ?? 'Folder';
	}

	/** Into a folder of the list (`chat`, or an attached folder's key), at its top. */
	enterRoot(root: string): void {
		this.enter(root, root === OWN_ROOT ? ROOT : '', null);
	}

	/** Goes into a folder (or back to one). */
	go(path: string, focus: string | null = null): void {
		if (this.chat === null || this.root === HOME || !this.pathFine(path)) return;

		this.path = path;
		this.dir = null;
		this.failed = false;
		this.gone = false;
		this.detached = false;
		this.refocus = { rel: focus };
		this.moved();
		void this.load();
	}

	/** To the list of every folder the chat works in; `focus` is the folder just left (its row takes the focus). */
	goHome(focus: string | null = null): void {
		this.enter(HOME, '', focus);
	}

	/** Reads the list of folders quietly while a folder is on screen, so the path bar knows whether "This chat" is a list (the panel asks once per folder it shows). */
	async learnRoots(): Promise<void> {
		const chat = this.chat;

		if (chat === null) return;

		const [listed, dropped] = await Promise.all([loadChatRoots(chat), loadChatAttachments(chat)]);

		if (this.chat !== chat) return;

		if (listed !== null) this.roots = listed;

		if (dropped !== null) this.drops = dropped;
	}

	/** Reads the folder on screen; `quiet` (the 15 s poll, the switch) keeps the rows that are shown while it reads. 'dropped': the answer was for something no longer on screen. */
	async load(quiet = false): Promise<'shown' | 'failed' | 'dropped'> {
		const chat = this.chat;

		if (chat === null || !this.restored) return 'dropped';

		const path = this.path;
		const hidden = this.hidden;
		const read = ++this.reads;

		if (!quiet) this.failed = false;

		const root = this.root;

		if (root === HOME) {
			const [listed, dropped] = await Promise.all([loadChatRoots(chat), loadChatAttachments(chat)]);

			if (this.chat !== chat || this.root !== HOME || read !== this.reads) return 'dropped';

			if (dropped !== null) this.drops = dropped;

			if (listed === null) {
				this.failed = this.roots === null;

				return 'failed';
			}

			this.roots = listed;
			this.failed = false;

			return 'shown';
		}

		const next = root === OWN_ROOT ? await loadChatDir(chat, path, hidden) : await loadRootDir(chat, root, path);

		// the answer is for another chat, folder or setting, or an older read: not shown
		if (this.chat !== chat || this.root !== root || this.path !== path || this.hidden !== hidden || read !== this.reads) return 'dropped';

		if (next === 'gone' || next === 'refused') {
			// the top of an attached folder that answers "no such folder": the folder is not attached any more
			if (root !== OWN_ROOT && path === '') {
				this.detached = next === 'gone';
				this.failed = next !== 'gone' && this.dir === null;
				this.dir = null;

				return next === 'gone' ? 'shown' : 'failed';
			}

			if (root === OWN_ROOT && isRoot(path)) {
				this.failed = this.dir === null;

				return 'failed';
			}

			// the nearest folder above that exists, found by asking again one level up (a folder the store will not take at all goes straight to the top);
			// the focus is not moved: a quiet read can find the folder gone while the person types elsewhere
			this.path = root === OWN_ROOT ? (next === 'refused' ? ROOT : parentOf(path)) : next === 'refused' ? '' : rootParentOf(path);
			this.dir = null;
			this.gone = true;
			this.moved();

			return this.load();
		}

		if (next) {
			this.dir = next;
			this.failed = false;

			if (!hidden) this.hiddenSeen = { count: next.hiddenCount, path };

			return 'shown';
		}

		this.failed = this.dir === null;

		return 'failed';
	}

	/** Takes back the place this chat was left in (null: "Made in this chat" at its top, or, with `listFirst`, the list of folders when the chat has any besides its own): a chat folder's path, `@root/<key>[/<path>]` or `@home`. A place the store would refuse is dropped, with the same line as for a folder that is gone, and the top is shown. */
	restore(saved: string | null, listFirst = false): void {
		if (this.restored) return;

		this.restored = true;

		// `listFirst` (the panel): nothing was left, so a chat with folders attached opens on the list of them, any other on its own folder. The list is read first, so the wrong one never flashes.
		if (saved === null && listFirst) {
			this.root = HOME;
			this.path = '';
			void this.openDefault();

			return;
		}

		const spot = saved === null ? null : spotOf(saved);

		this.root = spot?.root ?? OWN_ROOT;
		this.path = spot?.path ?? ROOT;

		// a remembered place the store would never take (a damaged or hostile record) is forgotten
		if (saved !== null && spot === null) {
			this.gone = true;
			this.moved();
		}

		void this.load();
	}

	/** Another chat came on screen: its own folder (taken back by `restore`), never the last chat's rows. */
	setChat(id: string | null): void {
		if (id === this.chat) return;

		this.chat = id;
		this.root = OWN_ROOT;
		this.roots = null;
		this.drops = null;
		this.detached = false;
		this.path = ROOT;
		this.hidden = false;
		this.dir = null;
		this.failed = false;
		this.gone = false;
		this.refocus = null;
		this.hiddenSeen = null;
		this.switchFailed = false;
		this.restored = id === null; // the new-chat page has no folder to take back
		this.reads++; // an answer still on its way belongs to the chat before
	}

	setView(view: FilesView): void {
		this.view = view;
		appStorage.setItem(FILES_VIEW_KEY, view);
	}

	async toggleHidden(): Promise<void> {
		// an attached folder lists everything: there is nothing to switch
		if (this.root !== OWN_ROOT) return;

		const before = this.hidden;

		this.hidden = !before;
		this.switchFailed = false;

		// the rows stay while it reads; if the store cannot answer, the switch goes back to match the rows that are shown
		if ((await this.load(true)) === 'failed' && this.hidden === !before) {
			this.hidden = before;
			this.switchFailed = true;
		}
	}

	/** To the folder above; the one just left is the row that takes the focus. */
	up(): void {
		if (this.root === HOME) return;

		if (this.root === OWN_ROOT) {
			if (!isRoot(this.path)) this.go(parentOf(this.path), this.path);
			else if (this.hasHome) this.goHome(OWN_ROOT);

			return;
		}

		// an attached folder: one level up, and from its top back to the list of folders
		if (this.path === '') this.goHome(this.root);
		else this.go(rootParentOf(this.path), this.path);
	}

	private enter(root: string, path: string, focus: string | null): void {
		if (this.chat === null || this.restored === false) return;

		this.root = root;
		this.path = path;
		this.dir = null;
		this.failed = false;
		this.gone = false;
		this.detached = false;
		this.hidden = false;
		this.hiddenSeen = null;
		this.switchFailed = false;
		this.refocus = { rel: focus };
		this.moved();
		void this.load();
	}

	private moved(): void {
		if (this.chat !== null) this.onmove?.(this.chat, spotText(this.root, this.path));
	}

	/** The first look at a chat with nothing remembered: the list of folders when there are any besides its own, else its own folder (also when the store cannot say). */
	private async openDefault(): Promise<void> {
		const chat = this.chat;

		if (chat === null) return;

		const [listed, dropped] = await Promise.all([loadChatRoots(chat), loadChatAttachments(chat)]);

		// (not tied to the read count: the 15 s poll may read the same list meanwhile; what matters is that the person has not gone anywhere)
		if (this.chat !== chat || this.root !== HOME) return;

		if (listed !== null) this.roots = listed;

		if (dropped !== null) this.drops = dropped;

		if (listed !== null && (listed.roots.some((r) => !r.own) || (dropped?.length ?? 0) > 0)) {
			this.failed = false;

			return;
		}

		this.root = OWN_ROOT;
		this.path = ROOT;
		void this.load();
	}

	/** a path the store would take inside the folder on screen */
	private pathFine(path: string): boolean {
		return this.root === OWN_ROOT ? pathOk(path) : rootPathOk(path);
	}
}
