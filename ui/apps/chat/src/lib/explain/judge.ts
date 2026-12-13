// The verdict on a hidden test run, from what the page reported. Pure: the app and the eval use the same one.

export interface Report {
	controls: number;
	elements: number;
	errors: string[];
	height: number;
}

export type Verdict = { ok: true } | { error: string; ok: false };

/** Fewest visible things a drawing must have. */
export const MIN_ELEMENTS = 3;
const MAX_ERRORS = 5;
const MAX_LINE = 200;

export function judge(report: Report, expectControl: boolean): Verdict {
	if (report.errors.length > 0) {
		const lines = report.errors.slice(0, MAX_ERRORS).map((e) => `The page raised an error: ${e.slice(0, MAX_LINE)}`);

		return { error: lines.join('\n'), ok: false };
	}

	if (report.elements < MIN_ELEMENTS || report.height <= 0) {
		return { error: `The page drew nothing visible (it showed ${report.elements} visible things, at least ${MIN_ELEMENTS} are needed).`, ok: false };
	}

	if (expectControl && report.controls === 0) {
		return { error: 'The page uses a slider or button but none appears in the page.', ok: false };
	}

	return { ok: true };
}
