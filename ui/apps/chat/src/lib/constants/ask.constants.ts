/**
 * The caps on what one message can carry as selected things (docs/plans/select-and-ask.md 3.4). One place, so the list, the block the model reads and the
 * cards all agree. Over a cap the person is told in plain words (`ASK_REFUSAL_TEXT`); nothing is dropped silently.
 */
export const ASK_LIMITS = {
	/** a comment on one card */
	MAX_COMMENT: 1000,
	/** a heading kept with a place */
	MAX_HEADING: 120,
	/** selected things in one message */
	MAX_ITEMS: 20,
	/** pictures in one message (about 1,300 tokens each) */
	MAX_PICTURES: 6,
	/** one quote (the same as a pinned web selection) */
	MAX_QUOTE: 4000,
	/** a title or an address in the block */
	MAX_TITLE: 200,
	/** the words of all quotes together */
	MAX_TOTAL: 24000
} as const;

/** Files attached as text (C-346): the same fence as the selected things, with caps sized for whole files. */
export const ATTACH_LIMITS = {
	/** one file's words; longer is cut and the model is told */
	MAX_FILE: 200_000,
	/** files in one message */
	MAX_FILES: 20,
	/** the words of all files in one message */
	MAX_TOTAL: 400_000
} as const;

/**
 * Pictures (docs/plans/select-and-ask.md 3.6). What goes to the model stays at the measured caps (1,568 px longest side, 1.3 MP, about 1,280 tokens per megapixel,
 * docs/PERFORMANCE.md); what is DECODED is capped first, from the file's own first bytes, so a small file that claims to be enormous is never opened.
 */
export const ASK_PICTURE = {
	/** a drawing's box is its strokes plus this share of the page's shorter side, on every side, so the model sees what was drawn on */
	DRAW_MARGIN: 0.25,
	/** the longest side of a picture sent, in pixels */
	MAX_SIDE: 1568,
	/** the biggest picture sent, in megapixels */
	MAX_MP: 1.3,
	/** one picture as a PNG: over this it is scaled down again (a noisy picture can be far bigger than its pixels say) */
	MAX_OUTPUT_BYTES: 4_000_000,
	/** points kept in one stroke */
	MAX_RAW_POINTS: 20_000,
	MAX_POINTS: 200,
	/** a picture file the app will open to cut from */
	MAX_SOURCE_BYTES: 25_000_000,
	/** pixels in a picture the app will decode (8,000 x 8,000) */
	MAX_SOURCE_PIXELS: 64_000_000,
	/** the longest side of a picture the app will decode */
	MAX_SOURCE_SIDE: 20_000,
	/** an SVG is text, and every byte of it is read */
	MAX_SVG_BYTES: 2_000_000,
	/** strokes kept in one drawing */
	MAX_STROKES: 30,
	/** a box smaller than this, in pixels of what is shown, is a click and not an area */
	MIN_BOX_PX: 8,
	/** how far an arrow key moves the crosshair, and with Shift */
	STEP_PX: 10,
	STEP_SHIFT_PX: 50
} as const;

/**
 * The Ask pill's inks (docs/plans/ask-pill.md): marks are burned into the picture, so the colours are plain hex (the CSS tokens `--ask-ink-1..6` in
 * semantic.css hold the same six for the pill's swatches). The first is the default. Never red (failure) and never amber (warning).
 */
export const ASK_INK = {
	/** the longest label a Text mark carries, in characters */
	MAX_TEXT: 60,
	palette: ['#d4663a', '#3b6fd8', '#2f9e5b', '#7c5cd6', '#1f9ab0', '#2b2b2e']
} as const;

export const ASK_REFUSAL_TEXT = {
	characters: 'That is all the words one message can carry (24,000). Send these first.',
	items: `That is the most for one message (${ASK_LIMITS.MAX_ITEMS}). Send these first.`,
	pictures: `That is the most pictures for one message (${ASK_LIMITS.MAX_PICTURES}). Send these first.`
} as const;

/** What a person is told when a selection cannot be asked about. */
export const ASK_SELECTION_REFUSAL = {
	empty: 'Select some words first.',
	outside: 'Select inside one file or page.',
	'two-parts': 'Select inside one file or page.'
} as const;
