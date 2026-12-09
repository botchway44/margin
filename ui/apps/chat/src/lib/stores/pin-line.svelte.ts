/**
 * The line under the chat that says what was just pinned, with Undo and Go to message (docs/plans/pins.md section 8, "Under a reply"). One line at a time:
 * a new pin replaces it. It belongs to one chat and goes when the person opens another.
 */
import type { AutoLine } from '#lib/utils/pin-auto.ts';

/** added / duplicate / removed: a pin by hand (or its Undo); auto: Margin pinned as the chat went (the line is `auto`, one reply's pins) */
export type PinLineKind = 'added' | 'auto' | 'duplicate' | 'removed';

export interface PinLineState {
	conv: string;
	kind: PinLineKind;
	/** the pin's id, for Undo */
	id: string | null;
	/** the words, as pinned */
	text: string;
	/** "shortened to 480 of 2,300 characters" */
	note: string | null;
	/** the message to go to; null for a web pin */
	msg: string | null;
	/** the page's address for a web pin (shown, so the person sees what is kept) */
	url: string | null;
	/** kind `auto`: the pins this reply made, the older pins moved, and what did not fit */
	auto?: AutoLine;
}

const GONE_MS = 20_000;

class PinLineStore {
	line = $state<PinLineState | null>(null);
	private timer: ReturnType<typeof setTimeout> | undefined;

	clear(): void {
		clearTimeout(this.timer);
		this.line = null;
	}

	show(line: PinLineState): void {
		clearTimeout(this.timer);
		this.line = line;
		// an Undo that is still on offer stays a while; a plain note goes sooner
		this.timer = setTimeout(
			() => this.clear(),
			line.kind === 'added' || line.kind === 'auto' ? GONE_MS : 6000
		);
	}
}

export const pinLine = new PinLineStore();
