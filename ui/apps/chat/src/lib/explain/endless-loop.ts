// A HINT, NOT A PROTECTION. A cheap check for the commonest way a page freezes: a loop with no way out (`while (true) {}`, `for (;;) {}`).
// Not a proof (a hostile page can hide a loop; the hidden test's time limit and the watchdog are for that), but a model
// that wrote one by mistake is told at once. It is bypassed by `while (1 > 0)`, a loop in a timer, and so on: the real protection is
// the watchdog that ends the frame's process (mount-frame.ts, preflight.ts, desktop/explain-kill.js). Comments are ignored.

const COMMENTS = /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
const START = /\b(?:while\s*\(\s*(?:true|1|!0|!false)\s*\)|for\s*\(\s*;\s*;\s*\))\s*(\{|;)/g;
const WAY_OUT = /\b(?:break|return|throw)\b/;

function bodyOf(source: string, open: number): string {
	let depth = 0;

	for (let i = open; i < source.length; i++) {
		if (source[i] === '{') depth += 1;

		if (source[i] === '}') {
			depth -= 1;

			if (depth === 0) return source.slice(open + 1, i);
		}
	}

	return source.slice(open + 1);
}

/** The words to send the model when the page has a loop that never ends; null when it has none. */
export function findEndlessLoop(raw: string): string | null {
	const source = raw.replace(COMMENTS, ' ');

	for (const match of source.matchAll(START)) {
		const end = (match.index ?? 0) + match[0].length;

		if (match[1] === ';' || !WAY_OUT.test(bodyOf(source, end - 1))) {
			return 'The page has a loop that never ends (a while(true) or for(;;) loop with no break or return).';
		}
	}

	return null;
}
