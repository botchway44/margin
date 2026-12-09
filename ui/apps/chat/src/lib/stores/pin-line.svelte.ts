/**
 * The line under the chat that says what was just pinned, with Undo and Go to message (docs/plans/pins.md section 8, "Under a reply"). One line at a time:
 * a new pin replaces it. It belongs to one chat and goes when the person opens another.
 */
export type PinLineKind = 'added' | 'duplicate' | 'removed';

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
}

const GONE_MS = 20_000;

class PinLineStore {
	line = $state<PinLineState | null>(null);
	private timer: ReturnType<typeof setTimeout> | undefined;

	show(line: PinLineState): void {
		clearTimeout(this.timer);
		this.line = line;
		// an Undo that is still on offer stays a while; a plain note goes sooner
		this.timer = setTimeout(() => this.clear(), line.kind === 'added' ? GONE_MS : 6000);
	}

	clear(): void {
		clearTimeout(this.timer);
		this.line = null;
	}
}

export const pinLine = new PinLineStore();
