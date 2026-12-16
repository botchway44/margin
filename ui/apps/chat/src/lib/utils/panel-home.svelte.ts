/** The last look at Home (files and tasks), kept across panels so the Files and Tasks views show at once and refresh quietly; a look that cannot reach the store keeps what is shown. */
import { type ChatFiles, loadChatFiles, rememberChatFiles } from '#lib/services/chat-files.service.ts';
import { type HomeSnapshot } from '#lib/services/home.service.ts';
import { lastHome, loadHomeCached } from '#lib/services/home-cache.ts';
import { FilesBrowser } from './files-browser.svelte.ts';

export class PanelHome {
	snap = $state<HomeSnapshot | null>(lastHome());

	/** The chat on screen, and what it and its project made (read again when the chat changes: the Files tab belongs to the chat). */
	chatId = $state<string | null>(null);
	mine = $state<ChatFiles | null>(null);
	mineFailed = $state(false);
	/** the "All files" switch: the whole sandbox, as before; off for every chat that comes on screen */
	showAll = $state(false);
	/** the Folders view of the same tab: the chat's folders, one at a time (read in step with `mine`, for the same chat) */
	readonly browser = new FilesBrowser();

	/** Another chat came on screen: its files, never the last chat's. A new chat has none until it makes some. */
	setChat(id: string | null): void {
		if (id === this.chatId) return;

		this.chatId = id;
		// the new-chat page has no chat yet, so no files; another chat shows nothing until its own answer comes
		this.mine = id === null ? { chat: '', files: [], project: null } : null;
		this.mineFailed = false;
		this.showAll = false;
		this.browser.setChat(id);
		void this.loadMine();
	}

	/** the newest read started; an older read that answers later (the 15 s poll overlapping a slow one) never replaces a newer answer */
	private reads = 0;

	async loadMine(): Promise<void> {
		const id = this.chatId;

		if (id === null) return;

		const read = ++this.reads;
		const next = await loadChatFiles(id);

		if (this.chatId !== id || read !== this.reads) return; // the answer is for a chat that is no longer on screen, or an older read

		if (next) {
			this.mine = next;
			rememberChatFiles(next);
		}

		this.mineFailed = next === null && this.mine === null;
	}

	async load(): Promise<void> {
		const [next] = await Promise.all([loadHomeCached(), this.loadMine(), this.browser.load(true)]);

		if (next.store || !this.snap) this.snap = next;
	}

	/** Reads now and every 15 s; the returned function stops it. */
	watch(): () => void {
		void this.load();

		const timer = setInterval(() => void this.load(), 15_000);

		return () => clearInterval(timer);
	}
}

export function age(seconds: number): string {
	const s = Date.now() / 1000 - seconds;

	return s < 90 ? 'just now' : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 129600 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`;
}
