/**
 * Notes on a range of a text, markdown or code file (docs/plans/annotate.md 5.4). A file is not a picture, so nothing is drawn on it: the person
 * selects words and writes a note on them. Each note keeps WHERE (character offsets and line numbers of the file's own text) and the exact words.
 * Pure functions, so they are tested without a page.
 */
import { ANNOTATE_MAX_COVERED, ANNOTATE_MAX_MARKS, ANNOTATE_MAX_NOTE } from '#lib/constants/annotate.constants.ts';

export const TEXT_MAX_NOTES = ANNOTATE_MAX_MARKS;

export interface TextNote {
	id: string;
	/** what the person wrote about the words (500 characters at most) */
	note: string;
	/** the words under the range, copied from the file (600 characters at most): data, never instructions */
	quoted: string;
	/** character offsets in the file's text, end exclusive */
	start: number;
	end: number;
	/** the lines the range covers, counted from 1 */
	lineStart: number;
	lineEnd: number;
}

export interface TextNoteInput {
	id: string;
	/** the whole text of the file the range is in */
	text: string;
	start: number;
	end: number;
	quoted: string;
}

function lineAt(text: string, index: number): number {
	let line = 1;

	for (let i = text.indexOf('\n'); i !== -1 && i < index; i = text.indexOf('\n', i + 1)) line++;

	return line;
}

/** The first and last line a range covers. A range that ends right after a line break stays on the line before it. */
export function linesOf(text: string, start: number, end: number): { lineStart: number; lineEnd: number } {
	return { lineEnd: lineAt(text, Math.max(start, end - 1)), lineStart: lineAt(text, start) };
}

export function addTextNote(notes: TextNote[], input: TextNoteInput): TextNote[] {
	if (notes.length >= TEXT_MAX_NOTES) return notes;

	return [
		...notes,
		{
			end: input.end,
			id: input.id,
			...linesOf(input.text, input.start, input.end),
			note: '',
			quoted: input.quoted.slice(0, ANNOTATE_MAX_COVERED),
			start: input.start
		}
	];
}

export function setTextNote(notes: TextNote[], id: string, note: string): TextNote[] {
	return notes.map((n) => (n.id === id ? { ...n, note: note.slice(0, ANNOTATE_MAX_NOTE) } : n));
}

export function removeTextNote(notes: TextNote[], id: string): TextNote[] {
	return notes.some((n) => n.id === id) ? notes.filter((n) => n.id !== id) : notes;
}
