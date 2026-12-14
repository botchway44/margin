import { ASK_PICTURE } from '#lib/constants/ask.constants.ts';

/** Mark up (docs/plans/annotate.md): limits and the numbers a measured picture cost sets. */

/** The biggest annotated picture sent, in megapixels. Applies only to marked-up pictures (the global `maxImageMPixels` stays as it is). */
export const ANNOTATE_MAX_MP = ASK_PICTURE.MAX_MP;

/** The longest side of an annotated picture, in pixels. */
export const ANNOTATE_MAX_SIDE = ASK_PICTURE.MAX_SIDE;

/** At most this many marks on one picture, so a runaway stops. */
export const ANNOTATE_MAX_MARKS = 30;

/** The longest note, in characters. */
export const ANNOTATE_MAX_NOTE = 500;

/** A pen stroke is simplified to at most this many points. */
export const ANNOTATE_MAX_PEN_POINTS = 200;

/** Text copied from a page or file under a mark is cut here. */
export const ANNOTATE_MAX_COVERED = 600;

/** The picture's title and source in the message are cut here. */
export const ANNOTATE_MAX_TITLE = 200;

/** Mark colours: the accent and one neutral dark outline, readable on any page. Never red (red means failure) and never amber. */
export const ANNOTATE_COLOUR = '#4f46e5';
export const ANNOTATE_OUTLINE = '#1c1c1e';

/** What a mark kind is called to a person. "Note" is the numbered mark; the word Pin is only for pinned facts. */
export const ANNOTATE_KIND_LABEL = {
	arrow: 'arrow',
	box: 'box',
	ellipse: 'ellipse',
	highlight: 'highlight',
	line: 'line',
	note: 'note',
	pen: 'pen',
	step: 'step',
	text: 'text'
} as const;

/** A PDF send ticks at most this many pages by default (about 7k tokens worst case). */
export const ANNOTATE_PDF_DEFAULT_PAGES = 4;

/** About what one marked-up page costs the model, from the measured 1,280 tokens per megapixel at the 1.3 MP cap (docs/PERFORMANCE.md). */
export const ANNOTATE_TOKENS_PER_PAGE = 1650;

/** The size of a Note's reading area on a PDF page, in pixels of the 108 dpi picture. */
export const ANNOTATE_NOTE_SQUARE_PX = 24;

/** Zoom steps in the Mark up view of a paged file (1 = the page fits the room). */
export const ANNOTATE_ZOOM_STEPS = [1, 1.5, 2, 3] as const;
