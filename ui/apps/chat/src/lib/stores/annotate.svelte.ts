/**
 * Mark up: which surface is open and the marks on it (docs/plans/annotate.md 3.1). One at a time. The marks are kept for the session under the
 * surface's key, so leaving mid-way and coming back (Back) does not lose work; Discard or quitting drops them.
 */
import { type History, type Mark, newHistory } from '#lib/utils/annotate/model.ts';

/** What a surface hands the layer: one or more pictures and where they came from. The layer knows nothing about browsers, files or PDFs. */
export interface Loaded {
	picture: Blob;
	width: number;
	height: number;
}

/** A file with pages (a PDF): the picture and the text of ONE page at a time. */
export interface PagedSource {
	count: number;
	render: (page: number) => Promise<Loaded>;
	/** the text under a mark on that page; '' for a scan */
	textUnder: (page: number, mark: Mark) => Promise<string>;
}

export interface Surface {
	kind: 'image' | 'pdf';
	/** stable per picture, so the marks come back when it is opened again */
	key: string;
	title: string;
	/** an address or file name, or '' */
	source: string;
	/** plain words: "an image in this chat" */
	kindLabel: string;
	/** loads the picture; may fail (a Retry is shown) */
	load: () => Promise<Loaded>;
	/** a file with pages: opens it so any page can be asked for */
	openPages?: () => Promise<PagedSource>;
	/** the page to show first (1 when absent) */
	startPage?: number;
}

/** The words and picture one Send put aside for a chat's own message box. */
export interface Inbox {
	chatId: string;
	message: string;
	files: ChatUploadedFile[];
	seq: number;
}

class AnnotateStore {
	inbox = $state<Inbox | null>(null);
	surface = $state<Surface | null>(null);
	/** the marks per surface key, kept for the session */
	private kept = new Map<string, History>();
	private seq = 0;

	close(): void {
		this.surface = null;
	}

	deliverToChat(chatId: string, message: string, files: ChatUploadedFile[]): void {
		this.inbox = { chatId, files, message, seq: ++this.seq };
	}

	/** Back to a blank sheet: the marks are dropped. */
	discard(): void {
		if (this.surface) this.kept.delete(this.surface.key);

		this.surface = null;
	}

	hasMarks(key: string): boolean {
		return (this.kept.get(key)?.marks.length ?? 0) > 0;
	}

	history(key: string): History {
		return this.kept.get(key) ?? newHistory();
	}

	keep(key: string, history: History): void {
		this.kept.set(key, history);
	}

	open(surface: Surface): void {
		this.surface = surface;
	}

	/** The chat's message box took it. */
	takeInbox(seq: number): void {
		if (this.inbox?.seq === seq) this.inbox = null;
	}
}

export const annotateStore = new AnnotateStore();
