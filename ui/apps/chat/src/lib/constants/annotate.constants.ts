/** Mark up (docs/plans/annotate.md): limits and the numbers a measured picture cost sets. */

/** The biggest annotated picture sent, in megapixels. Applies only to marked-up pictures (the global `maxImageMPixels` stays as it is). */
export const ANNOTATE_MAX_MP = 1.3;

/** The longest side of an annotated picture, in pixels. */
export const ANNOTATE_MAX_SIDE = 1568;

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
	highlight: 'highlight',
	note: 'note',
	pen: 'pen',
	text: 'text'
} as const;
