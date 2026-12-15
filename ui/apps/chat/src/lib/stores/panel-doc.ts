/** What a chat attachment opened in the side panel holds: a picture or a PDF, both from an attachment in a chat (docs/plans/select-and-ask.md 3.7, docs/plans/chat-pdf-in-panel.md). Held in memory only. */
interface PanelDocBase {
	name: string;
	/** the chat it was opened from (its ask key): it is shown only there, and is back when that chat is */
	chat: string;
}

export interface PanelImageDoc extends PanelDocBase {
	kind: 'image';
	/** a data or object address of the picture */
	url: string;
}

export interface PanelPdfDoc extends PanelDocBase {
	kind: 'pdf';
	/** the file's bytes, read when the viewer opens it (no copy is made at open time) */
	bytes: () => Promise<ArrayBuffer>;
	/** the key its markers and cards are kept under: one attachment, even when two share a name */
	key: string;
	/** the size, when known, so a file over the cap is refused before anything is read */
	size?: number;
}

export type PanelDoc = PanelImageDoc | PanelPdfDoc;
