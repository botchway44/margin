/**
 * Limits for asking about a PDF page (docs/plans/select-and-ask.md 3.7). A PDF is a stranger's file: its page sizes, runs of text and byte count are
 * whatever its author wrote, so every number the app works from is capped here, in one place.
 */
export const ASK_PDF = {
	/** a drawing's picture shows this much room around the strokes, as a share of the page's shorter side (the model sees context) */
	DRAW_MARGIN: 0.25,
	/** the biggest file the viewer reads into memory */
	MAX_BYTES: 100 * 1024 * 1024,
	/** a page side the PDF format allows at most (200 inches); a page bigger than this is refused for a picture */
	MAX_PAGE_POINTS: 14400,
	/** pen points kept for one drawing, so a runaway scribble stays small */
	MAX_STROKE_POINTS: 2000,
	/** text runs read from one page for the words under a box; more is cut and says so */
	MAX_TEXT_ITEMS: 20000,
	/** pixels the page on screen may hold (its canvas, at the screen's pixel ratio), so a huge page cannot ask for a canvas the browser refuses */
	MAX_VIEW_PIXELS: 36_000_000,
	/** the smallest side of an area, as a fraction of the page: a click or a sliver is not an area */
	MIN_BOX: 0.01
} as const;

/** What a person is told when a PDF page cannot be asked about as a picture. */
export const ASK_PDF_REFUSAL = {
	bad: 'This page has no size, so it cannot be shown as a picture.',
	huge: 'This page is too large to ask about as a picture. Select its words instead.'
} as const;
