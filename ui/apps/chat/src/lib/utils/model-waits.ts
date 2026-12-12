/** The wait before the answer starts and the reading speed, as the store sends them (GET /api/model/waits) and as words for the Model activity dialog. */

export interface Slowest {
	ms: number;
	t: number;
	paused: boolean;
	tokens: number;
}

export interface WaitSummary {
	slowest: Slowest;
	slowest10: number;
	typical: number;
}

export interface SizeRow {
	count: number;
	id: string;
	label: string;
	wait: WaitSummary | null;
}

export interface Waits {
	count: number;
	reading: { fastest: number; typical: number } | null;
	sizes: SizeRow[];
	wait: WaitSummary | null;
}

const isRecord = (v: object | null): v is Record<string, boolean | object | string | number | null> => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = (v: boolean | object | string | number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function summary(v: boolean | object | string | number | null | undefined): WaitSummary | null {
	if (!v || typeof v !== 'object' || !isRecord(v)) return null;

	const slow = v.slowest;
	const typical = num(v.typical);
	const slowest10 = num(v.slowest10);

	if (!slow || typeof slow !== 'object' || !isRecord(slow) || typical === null || slowest10 === null) return null;

	const ms = num(slow.ms);
	const t = num(slow.t);
	const tokens = num(slow.tokens);

	return ms === null || t === null || tokens === null ? null : { slowest: { ms, paused: slow.paused === true, t, tokens }, slowest10, typical };
}

/** The store's answer, checked field by field (null when it is an error or not the shape expected). */
export function parseWaits(body: object | null): Waits | null {
	if (!body || !isRecord(body) || num(body.count) === null || !Array.isArray(body.sizes)) return null;

	const reading = body.reading && typeof body.reading === 'object' && isRecord(body.reading) ? { fastest: num(body.reading.fastest), typical: num(body.reading.typical) } : null;
	const sizes: SizeRow[] = [];

	for (const row of body.sizes) {
		if (!row || typeof row !== 'object' || !isRecord(row) || typeof row.id !== 'string' || typeof row.label !== 'string') return null;

		sizes.push({ count: num(row.count) ?? 0, id: row.id, label: row.label, wait: summary(row) });
	}

	return {
		count: num(body.count) ?? 0,
		reading: reading && reading.fastest !== null && reading.typical !== null ? { fastest: reading.fastest, typical: reading.typical } : null,
		sizes,
		wait: summary(body.wait)
	};
}

/** A wait in plain words: "0.2 s", "30 s", "1 min 5 s". */
export function waitWords(ms: number): string {
	const secs = ms / 1000;

	if (secs < 10) return `${secs.toFixed(1)} s`;
	if (secs < 60) return `${Math.round(secs)} s`;

	const mins = Math.floor(secs / 60);
	const rest = Math.round(secs - mins * 60);

	return rest ? `${mins} min ${rest} s` : `${mins} min`;
}
