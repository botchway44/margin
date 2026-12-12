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

export interface WaitPoint {
	ms: number;
	paused: boolean;
	t: number;
	tokens: number;
	totalMs: number;
	written: number;
}

/** Chat sends only, timed by the chat page from the request leaving it to the first visible word (model_first_word.py). */
export interface FirstWord {
	count: number;
	fastest: number;
	/** one point per chat send in the range (thinned over long ranges), for the chart; paused ones are marked, never dropped */
	points: WaitPoint[];
	slowest: Slowest;
	slowest10: number;
	/** how many sends began with hidden thinking, and the typical time to that first thinking token */
	thinking: { count: number; typical: number } | null;
	typical: number;
}

export interface Waits {
	count: number;
	/** null when no chat send was recorded in the range */
	firstWord: FirstWord | null;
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

function firstWord(v: boolean | object | string | number | null | undefined): FirstWord | null {
	if (!v || typeof v !== 'object' || !isRecord(v)) return null;

	const count = num(v.count);
	const typical = num(v.typical);
	const slowest10 = num(v.slowest10);
	const fastest = num(v.fastest);
	const slow = v.slowest;

	if (!count || typical === null || slowest10 === null || fastest === null || !slow || typeof slow !== 'object' || !isRecord(slow)) return null;

	const found = summary({ slowest: slow, slowest10, typical });
	const think = v.thinking && typeof v.thinking === 'object' && isRecord(v.thinking) ? { count: num(v.thinking.count), typical: num(v.thinking.typical) } : null;

	const points: WaitPoint[] = [];

	if (Array.isArray(v.points)) {
		for (const p of v.points) {
			if (!p || typeof p !== 'object' || !isRecord(p)) continue;

			const [ms, t, tokens, totalMs, written] = [num(p.ms), num(p.t), num(p.tokens), num(p.totalMs), num(p.written)];

			if (ms !== null && t !== null && tokens !== null && totalMs !== null && written !== null) points.push({ ms, paused: p.paused === true, t, tokens, totalMs, written });
		}
	}

	return found ? { count, fastest, points, slowest: found.slowest, slowest10, thinking: think && think.count !== null && think.typical !== null ? { count: think.count, typical: think.typical } : null, typical } : null;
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
		firstWord: firstWord(body.firstWord),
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

/** Where a point on the chart reads out: "first word 9 s · writes 72 tok/s · 23 s in all" (the writing speed leaves out the wait). */
export function pointWords(p: WaitPoint): string {
	const writing = p.totalMs - p.ms;
	const speed = p.written > 1 && writing > 0 ? ` · writes ${Math.round(p.written / (writing / 1000))} tok/s` : '';

	return `first word ${waitWords(p.ms)}${speed} · ${waitWords(p.totalMs)} in all${p.paused ? ' · paused or asleep' : ''}`;
}

/**
 * The numbers the cards show, as plain labelled values: ONE place that builds them, so the cards and anything that wants to talk about them
 * (the chat that explains these numbers, C-317) read the same words. `clock` says a time of day.
 */
export function waitNumbers(waits: Waits, clock: (t: number) => string): { label: string; note: string; value: string }[] {
	const out: { label: string; note: string; value: string }[] = [];
	const flag = (paused: boolean) => (paused ? ' · paused or asleep' : '');
	const first = waits.firstWord;

	if (first) {
		out.push(
			{ label: 'Wait for the first word (chat sends)', note: `Slowest 10%: ${waitWords(first.slowest10)}`, value: waitWords(first.typical) },
			{ label: 'Fastest first word', note: `${first.count.toLocaleString()} ${first.count === 1 ? 'chat send' : 'chat sends'}`, value: waitWords(first.fastest) },
			{ label: 'Slowest first word', note: `${clock(first.slowest.t)} · ${first.slowest.tokens.toLocaleString()} new tokens${flag(first.slowest.paused)}`, value: waitWords(first.slowest.ms) }
		);
	}

	if (waits.wait && waits.reading) {
		out.push(
			{ label: 'Reading the new text, typical (every request)', note: `Slowest 10%: ${waitWords(waits.wait.slowest10)}`, value: waitWords(waits.wait.typical) },
			{ label: 'Reading the new text, slowest', note: `${clock(waits.wait.slowest.t)}${flag(waits.wait.slowest.paused)}`, value: waitWords(waits.wait.slowest.ms) },
			{ label: 'Reading speed', note: `Fastest ${Math.round(waits.reading.fastest).toLocaleString()} tok/s`, value: `${Math.round(waits.reading.typical).toLocaleString()} tok/s typical` }
		);
	}

	return out;
}
