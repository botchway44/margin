/**
 * The state of the Files tab's folder browser (docs/plans/files-browser.md, slice 2): which chat, which folder, whether package noise is shown, and
 * the last answer for that folder. The chat is captured once per read, with a sequence number, exactly as panel-home does: an answer for another
 * chat, another folder, another switch setting or an older read is dropped, never shown (a slow answer must not put the last chat's folder on screen).
 *
 * The current folder is kept per chat by the side panel (the Files tab's saved `path`): `onmove` tells it, `restore` takes it back, and nothing is
 * read before it was taken back (so a remembered folder never flashes the top first). "Show hidden" is off for every chat that comes on screen.
 */
import { appStorage } from '#lib/services/app-storage.ts';
import { type ChatDir, loadChatDir } from '#lib/services/chat-dir.service.ts';
import { isRoot, parentOf, pathOk, ROOT } from './files-path.ts';

export type FilesView = 'folders' | 'recent';

/** which view the Files tab opened on last: one setting for the whole app, not one per chat */
export const FILES_VIEW_KEY = 'Margin.filesView';

function savedView(): FilesView {
	return appStorage.getItem(FILES_VIEW_KEY) === 'recent' ? 'recent' : 'folders';
}

export class FilesBrowser {
	chat = $state<string | null>(null);
	path = $state(ROOT);
	hidden = $state(false);
	view = $state<FilesView>(savedView());
	/** the last answer for `path`; null until it comes (the skeleton shows) */
	dir = $state<ChatDir | null>(null);
	failed = $state(false);
	/** the folder the person was in is gone: the one above it is shown, with a line saying so */
	gone = $state(false);
	/** the remembered folder was taken back, so reading may begin */
	restored = $state(false);
	/** the row to focus once the next answer is shown: a folder's `rel` (the one just left), or '' for the first row; null leaves the focus alone */
	refocus = $state<string | null>(null);
	/** how many noise entries the folder `path` held when they were hidden: the switch reads "Show hidden (N)" even while they are shown */
	hiddenSeen = $state<{ path: string; count: number } | null>(null);
	/** called after the person moved: the side panel keeps the folder for this chat */
	onmove: ((chat: string, path: string) => void) | null = null;

	private reads = 0;

	/** Another chat came on screen: its own folder (taken back by `restore`), never the last chat's rows. */
	setChat(id: string | null): void {
		if (id === this.chat) return;

		this.chat = id;
		this.path = ROOT;
		this.hidden = false;
		this.dir = null;
		this.failed = false;
		this.gone = false;
		this.refocus = null;
		this.hiddenSeen = null;
		this.restored = id === null; // the new-chat page has no folder to take back
		this.reads++; // an answer still on its way belongs to the chat before
	}

	/** Takes back the folder this chat was left in (null: the top). A path the store would refuse is dropped, and the top is shown. */
	restore(saved: string | null): void {
		if (this.restored) return;

		this.restored = true;
		this.path = saved !== null && pathOk(saved) ? saved : ROOT;
		void this.load();
	}

	/** Goes into a folder (or back to one). */
	go(path: string, focus = ''): void {
		if (this.chat === null || !pathOk(path)) return;

		this.path = path;
		this.dir = null;
		this.failed = false;
		this.gone = false;
		this.refocus = focus;
		this.moved();
		void this.load();
	}

	/** To the folder above; the one just left is the row that takes the focus. */
	up(): void {
		if (isRoot(this.path)) return;

		this.go(parentOf(this.path), this.path);
	}

	toggleHidden(): void {
		this.hidden = !this.hidden;
		void this.load(true);
	}

	setView(view: FilesView): void {
		this.view = view;
		appStorage.setItem(FILES_VIEW_KEY, view);
	}

	private moved(): void {
		if (this.chat !== null) this.onmove?.(this.chat, this.path);
	}

	/** Reads the folder on screen; `quiet` (the 15 s poll, the switch) keeps the rows that are shown while it reads. */
	async load(quiet = false): Promise<void> {
		const chat = this.chat;

		if (chat === null || !this.restored) return;

		const path = this.path;
		const hidden = this.hidden;
		const read = ++this.reads;

		if (!quiet) this.failed = false;

		const next = await loadChatDir(chat, path, hidden);

		// the answer is for another chat, folder or setting, or an older read: not shown
		if (this.chat !== chat || this.path !== path || this.hidden !== hidden || read !== this.reads) return;

		if (next === 'gone') {
			if (isRoot(path)) {
				this.failed = this.dir === null;

				return;
			}

			// the nearest folder above that exists, found by asking again one level up
			this.path = parentOf(path);
			this.dir = null;
			this.gone = true;
			this.refocus = '';
			this.moved();

			return this.load();
		}

		if (next) {
			this.dir = next;
			this.failed = false;

			if (!hidden) this.hiddenSeen = { count: next.hiddenCount, path };
		} else this.failed = this.dir === null;
	}
}
