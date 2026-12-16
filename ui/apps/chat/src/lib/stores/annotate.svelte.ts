/**
 * Mark up: which surface is open and the marks on it (docs/plans/annotate.md 3.1). One at a time. The marks are kept for the session under the
 * surface's key, so leaving mid-way and coming back (Back) does not lose work; Discard or quitting drops them.
 */
import { type History, type Mark, newHistory } from '#lib/utils/annotate/model.ts';

/** What a surface that can read its own words (a web page) says sits under the marks. A password field's value is never one of them (the page says a placeholder). */
export interface SurfaceWords {
	/** mark id -> the words under it */
	covered: Record<string, string>;
	/** words the person had selected when they froze the page */
	selection: string;
}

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
	/** lets the document go (pdf.js keeps the whole file in memory until it is told) */
	close?: () => void;
}

export interface Surface {
	kind: 'browser' | 'image' | 'pdf';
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
	/** called when the layer closes: gives back what `openPages` opened */
	close?: () => void;
	/** the page to show first (1 when absent) */
	startPage?: number;
	/** asked once, at Send, for the words under the marks (a web page); never a picture-only surface */
	words?: (marks: Mark[]) => Promise<SurfaceWords>;
	/** words the person had selected on the surface when they opened Mark up */
	selected?: string;
	/** one plain line shown under the title, e.g. "The page was long, so the picture was scaled down." */
	notice?: string;
	/** called once when the layer closes however it closes (Close, Discard, Send): puts a hidden live view back */
	release?: () => void;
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
		this.leave();
	}

	/** Closes the layer and lets the surface put things back (once). */
	private leave(): void {
		const left = this.surface;

		this.surface = null;
		left?.release?.();
	}

	deliverToChat(chatId: string, message: string, files: ChatUploadedFile[]): void {
		this.inbox = { chatId, files, message, seq: ++this.seq };
	}

	/** Back to a blank sheet: the marks are dropped. */
	discard(): void {
		if (this.surface) this.kept.delete(this.surface.key);

		this.leave();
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
		if (this.surface && this.surface !== surface) this.leave();

		this.surface = surface;
	}

	/** The chat's message box took it. */
	takeInbox(seq: number): void {
		if (this.inbox?.seq === seq) this.inbox = null;
	}
}

export const annotateStore = new AnnotateStore();
