/**
 * Select and ask, pictures (docs/plans/select-and-ask.md 3.6): an area, a drawing or the whole picture becomes a card with a picture of exactly that. The
 * picture is cut on this page from the very picture the person is looking at, at its own resolution and under the caps (utils/picture/cut.ts), never fetched
 * again. Nothing is sent: the card waits above the message box. Asked from a project or a settings page it opens New chat, as words do.
 */
import { proposeAskItem } from '#lib/services/ask.service.ts';
import type { AskBox, AskItem, AskStroke } from '#lib/types/index.ts';
import type { Mark } from '#lib/utils/annotate/model.ts';
import { askAnchor } from '#lib/utils/ask/float-anchor.ts';
import { outlineStrokes } from '#lib/utils/ask/ink-outline.ts';
import { withWordsUnder } from '#lib/utils/ask/panel-item.ts';
import { itemFromArea, itemFromDrawing, itemFromWhole, type PictureSurface, type PictureWords } from '#lib/utils/ask/picture-item.ts';
import { drawingBox, strokesBox } from '#lib/utils/picture/crop.ts';
import { cutPicture, PictureCutError } from '#lib/utils/picture/cut.ts';
import type { AskRange } from '#lib/utils/selection/text-range.ts';
import { toast } from 'svelte-sonner';

const WHOLE: AskBox = { h: 1, w: 1, x: 0, y: 0 };
const MOVING = 'A moving picture goes as one still picture.';

/** A picture cut, or the reason in words; never throws. */
async function cut(img: HTMLImageElement, box: AskBox, strokes?: AskStroke[], marks?: Mark[]) {
	try {
		return await cutPicture(img, { box, marks, strokes });
	} catch (error) {
		toast.info(error instanceof PictureCutError ? error.message : 'Margin could not cut this picture.');

		return null;
	}
}

export interface PictureAsk {
	surface: PictureSurface;
	/** the picture the person is looking at, decoded */
	img: HTMLImageElement;
	/** more than one frame in the file */
	animated?: boolean;
	/** a picture of Margin's own panel over text (S6): the words under a box, read from the page, with the lines or paragraphs they are on */
	under?: (box: AskBox) => AskRange | null;
	/**
	 * The words a page has under a box of this picture (the live browser's frozen page). Null means the Ask is refused (the person was told); a picture of a file has none.
	 * A drawing asks for the box of its strokes, the whole picture for the whole box.
	 */
	words?: (box: AskBox) => Promise<PictureWords | null>;
	/** told the id once the card is really added (after the comment popover) */
	onadded?: (id: string) => void;
	/** what shows the picture on screen, when `img` is only decoded in memory (the panel's still) */
	frame?: () => Element | null | undefined;
}

/** The card waits for its comment: the popover opens under the Add to chat button when that is what asked, else under the box. True: it was offered. */
function propose(ask: PictureAsk, item: AskItem, box: AskBox, actions: readonly string[] = []): boolean {
	return proposeAskItem(item, { anchor: askAnchor(() => ask.frame?.() ?? ask.img, box, actions), onadded: ask.onadded });
}

/** The words for a box: undefined when the picture has no page behind it, null when refused. */
async function wordsFor(ask: PictureAsk, box: AskBox): Promise<PictureWords | null | undefined> {
	return ask.words ? ask.words(box) : undefined;
}

function said(animated: boolean | undefined): void {
	if (animated) toast.info(MOVING);
}

/** The box the person dragged. */
export async function askAboutArea(ask: PictureAsk, box: AskBox): Promise<boolean> {
	const words = await wordsFor(ask, box);

	if (words === null) return false;

	const made = await cut(ask.img, box);

	if (!made) return false;

	const added = propose(ask, withWordsUnder(itemFromArea(ask.surface, box, made.picture, crypto.randomUUID(), words), ask.under?.(box) ?? null), box);

	if (added) said(ask.animated);

	return added;
}

/** What the person drew: strokes in fractions of the whole picture. The picture is the strokes with a margin, the strokes burned in. */
export async function askAboutDrawing(ask: PictureAsk, strokes: AskStroke[], marks?: Mark[]): Promise<boolean> {
	if (strokes.length === 0) return false;

	const box = drawingBox(strokes, ask.img.naturalWidth, ask.img.naturalHeight);
	// the picture has room round the strokes, but what the person drew ABOUT is under the strokes: only those words are quoted
	const words = await wordsFor(ask, strokesBox(strokes) ?? box);

	if (words === null) return false;

	const made = await cut(ask.img, box, marks ? undefined : strokes, marks);

	if (!made) return false;

	const added = propose(ask, withWordsUnder(itemFromDrawing(ask.surface, box, strokes, made.picture, crypto.randomUUID(), words), ask.under?.(strokesBox(strokes) ?? box) ?? null), box, ['ask-draw-add']);

	if (added) said(ask.animated);

	return added;
}

/** The Ask pill's shapes (lines, arrows, rectangles, ellipses, steps, labels and pen strokes) as ONE card: the shapes are burned into the picture with their own ink, their outline is kept so the page can show where they were. */
export async function askAboutMarks(ask: PictureAsk, marks: Mark[]): Promise<boolean> {
	if (marks.length === 0) return false;

	return askAboutDrawing(ask, outlineStrokes(marks, ask.img.naturalWidth, ask.img.naturalHeight), marks);
}

/** "Ask about this picture": all of it, scaled to the caps. */
export async function askAboutPicture(ask: PictureAsk): Promise<boolean> {
	const words = await wordsFor(ask, WHOLE);

	if (words === null) return false;

	const made = await cut(ask.img, WHOLE);

	if (!made) return false;

	const added = propose(ask, itemFromWhole(ask.surface, made.picture, crypto.randomUUID(), words), WHOLE, ['ask-picture-whole', 'ask-draw-add']);

	if (added) said(ask.animated);

	return added;
}
