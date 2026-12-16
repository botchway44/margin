/**
 * Selected things (docs/plans/select-and-ask.md 3.1): what the person picked in the side panel and asks about in the chat.
 * The number of an item is its place in the list, never stored.
 */
export type AskKind = 'words' | 'area' | 'drawing' | 'page' | 'file' | 'shapes';

export type AskFrom = 'file' | 'pdf' | 'docx' | 'image' | 'web' | 'hidden-web' | 'log' | 'run' | 'attachment' | 'board';

export interface AskSource {
	from: AskFrom;
	/** file name or page title, clipped to 200 */
	title: string;
	/** file path, http(s) address, or '' */
	where: string;
	/** plain words: "a file in Margin", "a web page", "a log in Margin" */
	label: string;
	/** a file: `${modified}:${size}` when selected, used to say "changed since" */
	version?: string;
}

export interface AskBox {
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface AskPoint {
	x: number;
	y: number;
}

/** one pen stroke: points as fractions 0..1 of the page picture, so zoom and resize never move it */
export type AskStroke = AskPoint[];

export interface AskPlace {
	/** text files and logs, counted from 1 */
	lines?: [number, number];
	page?: number;
	/** Word, counted from 1 */
	paragraphs?: [number, number];
	/** the nearest heading above, clipped to 120 */
	heading?: string;
	/** an area or a drawing, fractions 0..1 of the page picture */
	box?: AskBox;
	/** character offsets in the part, to put the marker back after a re-render */
	start?: number;
	end?: number;
}

export interface AskPicture {
	/** data:image/png, capped */
	url: string;
	width: number;
	height: number;
}

export interface AskItem {
	id: string;
	kind: AskKind;
	source: AskSource;
	at: AskPlace;
	/** the exact words, invisible characters removed */
	quote?: string;
	picture?: AskPicture;
	/** a drawing's pen strokes, fractions of the page picture (put back on the page as its marker) */
	strokes?: AskStroke[];
	/** the person's own words, may be empty */
	comment: string;
	/** the quote or the picture was cut to fit the caps */
	cut?: boolean;
	/** set at Send: the file changed after it was selected */
	changed?: boolean;
}
