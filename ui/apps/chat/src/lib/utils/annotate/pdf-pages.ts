/** Which pages of a PDF go to the model (docs/plans/annotate.md 4.2 step 3): the ones with marks, all ticked up to a default cap. */
import {
	ANNOTATE_PDF_DEFAULT_PAGES,
	ANNOTATE_TOKENS_PER_PAGE
} from '#lib/constants/annotate.constants.ts';
import type { Mark } from '#lib/utils/annotate/model.ts';

export function pagesWithMarks(marks: Mark[]): number[] {
	return [...new Set(marks.map((m) => m.page))].sort((a, b) => a - b);
}

export function marksForPages(marks: Mark[], pages: number[]): Mark[] {
	return marks.filter((m) => pages.includes(m.page));
}

export function tickedByDefault(pages: number[]): number[] {
	return pages.slice(0, ANNOTATE_PDF_DEFAULT_PAGES);
}

export const approxTokens = (pages: number): number => pages * ANNOTATE_TOKENS_PER_PAGE;
