import { ASK_PICTURE } from '#lib/constants/ask.constants.ts';

/** Marks drawn on a picture (the pen, shapes and numbered steps of the select-and-ask pill): limits, colours and the zoom steps of a paged file. */

/** The biggest marked picture sent, in megapixels. */
export const MARK_MAX_MP = ASK_PICTURE.MAX_MP;

/** The longest side of a marked picture, in pixels. */
export const MARK_MAX_SIDE = ASK_PICTURE.MAX_SIDE;

/** At most this many marks on one picture, so a runaway stops. */
export const MARK_MAX_MARKS = 30;

/** The longest note, in characters. */
export const MARK_MAX_NOTE = 500;

/** A pen stroke is simplified to at most this many points. */
export const MARK_MAX_PEN_POINTS = 200;

/** Mark colours: the accent and one neutral dark outline, readable on any page. Never red (red means failure) and never amber. */
export const MARK_COLOUR = '#4f46e5';
export const MARK_OUTLINE = '#1c1c1e';

/** Zoom steps of a paged file (1 = the page fits the room). */
export const MARK_ZOOM_STEPS = [1, 1.5, 2, 3] as const;
