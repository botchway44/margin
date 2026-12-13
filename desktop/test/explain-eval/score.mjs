// The pure part of the eval: names of the checks, and the summary of a set of scored pages. No browser here.
export const CHECKS = ['renders', 'noErrors', 'hasControl', 'controlWorks', 'sizeOk'];

/** `rows` is [{ id, renders, noErrors, hasControl, controlWorks, sizeOk }]. */
export function summarize(rows) {
	const counts = Object.fromEntries(CHECKS.map((c) => [c, rows.filter((r) => r[c]).length]));
	const passing = rows.filter((r) => CHECKS.every((c) => r[c])).map((r) => r.id);

	return { total: rows.length, counts, passing, passRate: rows.length ? passing.length / rows.length : 0 };
}

export function table(rows) {
	const head = ['page', ...CHECKS];
	const line = (cells) => cells.map((c, i) => String(c).padEnd(i === 0 ? 24 : 14)).join('');

	return [line(head), ...rows.map((r) => line([r.id, ...CHECKS.map((c) => (r[c] ? 'yes' : 'NO'))]))].join('\n');
}
