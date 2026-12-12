import { waitNumbers, type Waits } from '#lib/utils/model-waits.ts';

/** What the Model activity dialog shows, as plain values. Numbers only: never chat text or file contents. */
export interface AskNumbersInput {
	/** a time of day, the same way the cards say it */
	clock: (t: number) => string;
	/** the range on screen in words ("8 Dec to 12 Dec", "the last 10 minutes") */
	range: string;
	waits: Waits | null;
	/** fastest and average writing speed (tok/s) in the range, or null when nothing was written */
	writing: { average: number; peak: number } | null;
}

const plural = (n: number, one: string, many: string) =>
	`${n.toLocaleString()} ${n === 1 ? one : many}`;

/**
 * The first message of the chat that explains the numbers on screen (C-317). It carries the same words the cards show (waitNumbers),
 * the counts, and the instruction to say what is normal, what is slow and what the numbers cannot show.
 */
export function askNumbersMessage({ clock, range, waits, writing }: AskNumbersInput): string {
	const lines = [`Here are the numbers on my Model activity screen for ${range}.`, ''];

	lines.push(
		writing
			? `- Writing speed: fastest ${writing.peak.toFixed(1)} tok/s, average while writing ${writing.average.toFixed(1)} tok/s`
			: '- No writing recorded in this range'
	);

	if (!waits || (waits.count === 0 && !waits.firstWord)) {
		lines.push('- No requests recorded yet');
	} else {
		for (const n of waitNumbers(waits, clock)) lines.push(`- ${n.label}: ${n.value} (${n.note})`);

		if (!waits.firstWord) lines.push('- No chat sends recorded yet');

		const thinking = waits.firstWord?.thinking;

		if (thinking)
			lines.push(
				`- Hidden thinking time is part of the first-word wait (thinking started after about ${(thinking.typical / 1000).toFixed(1)} s, in ${plural(thinking.count, 'chat send', 'chat sends')})`
			);

		const flagged = waits.firstWord?.points.filter((p) => p.paused).length ?? 0;

		lines.push(
			`- Requests: ${plural(waits.count, 'request', 'requests')} in all, ${plural(waits.firstWord?.count ?? 0, 'chat send', 'chat sends')}`
		);
		lines.push(
			`- Chat sends flagged paused or asleep: ${flagged} (left out of typical and slowest 10%)`
		);

		if (waits.wait)
			lines.push(
				`- Slowest reading flagged paused or asleep: ${waits.wait.slowest.paused ? 'yes' : 'no'}`
			);
	}

	lines.push(
		'',
		'Please explain these in plain words: what is normal, what is slow, and what cannot be known from these numbers.',
		'If a number cannot show why a request was slow, say so instead of guessing. Thinking time is not slow hardware, so do not call it that.'
	);

	return lines.join('\n');
}
