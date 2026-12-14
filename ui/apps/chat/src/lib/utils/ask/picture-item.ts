/**
 * The selected things a picture gives (docs/plans/select-and-ask.md 3.6, 3.7): an area, a drawing and the whole picture. Pure: the picture itself is cut
 * elsewhere (utils/picture/cut.ts) and arrives here as a data URL with its size. A name or title is the picture's own words, so it is cleaned and clipped the
 * same way as for words (and ask-parts.ts quotes it again in the block).
 */
import { ASK_LIMITS } from '#lib/constants/ask.constants.ts';
import type { AskBox, AskItem, AskPicture, AskSource, AskStroke } from '#lib/types/index.ts';
import { LABELS } from '#lib/utils/ask/place.ts';
import { limitStrokes } from '#lib/utils/picture/crop.ts';
import { cpSlice, sanitizePinText } from '#lib/utils/pins-block.ts';

/** Which picture something came from: an image file, a picture of a browser's page (the hidden one, or a window's), or an image attached in a chat and opened in the panel. */
export interface PictureSurface {
	/** `file`, `docx` and `log` are a picture of Margin's own panel over text (S6) */
	from: 'image' | 'hidden-web' | 'web' | 'attachment' | 'file' | 'docx' | 'log';
	/** the file name or page title */
	title: string;
	/** the file path, the page address, or '' */
	where: string;
	/** a file: `${modified}:${size}`; any other picture: a key of its bytes (`h:size:hash`). A marker shows only on the same version. */
	version?: string;
}

function sourceOf(surface: PictureSurface): AskSource {
	return {
		from: surface.from,
		label: LABELS[surface.from],
		title: cpSlice(sanitizePinText(surface.title, ASK_LIMITS.MAX_TITLE), ASK_LIMITS.MAX_TITLE) || 'Untitled',
		...(surface.version ? { version: surface.version } : {}),
		where: cpSlice(sanitizePinText(surface.where, 2000), 2000)
	};
}

/** The words a picture's page has under what was picked (the live browser's page): quoted beside the picture, cut when the page gave more than the cap. */
export interface PictureWords {
	text: string;
	cut: boolean;
}

function wordsOf(words: PictureWords | undefined): Pick<AskItem, 'cut' | 'quote'> {
	const text = words?.text.trim() ?? '';

	return text ? { quote: text, ...(words?.cut ? { cut: true } : {}) } : {};
}

/** The region the person dragged: its picture, cut at the picture's own resolution (and, for a page, the words under it). */
export function itemFromArea(surface: PictureSurface, box: AskBox, picture: AskPicture, id: string, words?: PictureWords): AskItem {
	return { at: { box }, comment: '', id, kind: 'area', picture, source: sourceOf(surface), ...wordsOf(words) };
}

/** What the person drew: the picture is the strokes' box with a margin, the strokes burned in; the strokes stay so the page can show them again. */
export function itemFromDrawing(surface: PictureSurface, box: AskBox, strokes: readonly AskStroke[], picture: AskPicture, id: string, words?: PictureWords): AskItem {
	return { at: { box }, comment: '', id, kind: 'drawing', picture, source: sourceOf(surface), strokes: limitStrokes(strokes), ...wordsOf(words) };
}

/** "Ask about this picture": the whole picture. A browser's picture is a page; a file or an attachment is a file. */
export function itemFromWhole(surface: PictureSurface, picture: AskPicture, id: string, words?: PictureWords): AskItem {
	return { at: {}, comment: '', id, kind: surface.from === 'hidden-web' || surface.from === 'web' ? 'page' : 'file', picture, source: sourceOf(surface), ...wordsOf(words) };
}

/** Whether an item came from this picture (so a marker shows only on its own picture). Compared as the cleaned source is. */
export function sameSurface(item: AskItem, surface: PictureSurface): boolean {
	const source = sourceOf(surface);

	// the version tells a rewritten file, a new picture of the same page, or a second pasted `image.png` from the one the marker was made on
	return item.source.from === source.from && item.source.where === source.where && item.source.title === source.title && (item.source.version ?? '') === (source.version ?? '');
}
