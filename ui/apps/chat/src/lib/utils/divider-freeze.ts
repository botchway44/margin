/**
 * Dragging the side panel's divider while the Browser tab is open (C-384). The live page is a native view that swallows the mouse, so it must step
 * aside while the divider moves. To keep the page looking as it was, a frozen PICTURE of it is shown in its place for the length of the drag:
 *
 *   hover           the pointer is over the divider: a picture of the page is taken ahead (at most about once a second) and kept for a moment
 *   down            nothing happens (a click is not a drag)
 *   moved > 3 px    with a picture in hand: it is shown and the page steps aside in the SAME tick. Without one: the page steps aside AT ONCE (the page
 *                   must never stay on screen under a moving pointer: it swallows the mouse) and the picture is shown the moment it arrives, if it does
 *   up              the page is placed again; the picture goes only once the page is placed (no blank frame between)
 *
 * The picture is display only: it lives in the page's memory for the length of the drag, never in a store, a chat or a message to the model.
 * Any failure (refused, slow, a bad answer) falls back to what happened before: the page steps aside and the area is blank until release.
 */

/** the pointer must move more than this many pixels before a press counts as a drag (a plain click never flickers) */
export const DRAG_SLOP = 3;
/** how long the desktop app is given for the picture; the desktop app's own limit is a little shorter */
export const FREEZE_WAIT_MS = 1500;
/** while the pointer stays over the divider, the picture ahead of time is taken again after this long */
export const REFRESH_MS = 900;
/** after the pointer leaves the divider, the picture ahead of time is kept this long, then dropped */
export const KEEP_MS = 2000;

/** the picture, and the size (CSS pixels) of the page it is of */
export interface FreezeShot {
	url: string;
	width: number;
	height: number;
}

/** What the desktop app answers to `freezeFrame`: a data address and the page's CSS size, or null for anything else. */
export function readFreezeShot(reply: Record<string, unknown>): FreezeShot | null {
	const { height, ok, url, width } = reply;

	if (ok !== true || typeof url !== 'string' || !url.startsWith('data:image/')) return null;

	if (typeof width !== 'number' || typeof height !== 'number' || !(width > 0) || !(height > 0)) return null;

	return { height, url, width };
}

export interface DividerFreezeDeps {
	/** ask the desktop app for the picture of the page on show; null when it refuses or cannot */
	capture: () => Promise<FreezeShot | null>;
	/** what page is on show now (its tab and address): a picture is only ever used for the page it is of */
	key: () => string;
	/** the page is taken off the screen (it swallows the mouse) */
	stepAside: () => void;
	/** the page is placed again; resolves once it is placed (and drawn) */
	bringBack: () => Promise<void>;
	/** show this picture in the panel body, or null to remove it */
	show: (shot: FreezeShot | null) => void;
}

export type DividerFreezeState = 'idle' | 'down' | 'aside' | 'returning';

interface Held {
	at: number;
	key: string;
	shot: FreezeShot;
}

export class DividerFreeze {
	state: DividerFreezeState = 'idle';
	private held: Held | null = null;
	private keepTimer: ReturnType<typeof setTimeout> | undefined;
	private run = 0;
	private shownKey: string | null = null;
	private taking = false;

	constructor(private readonly deps: DividerFreezeDeps) {}

	/** the panel went away: nothing is kept, the picture goes; the page is placed by the owner of the desktop app's rectangle */
	destroy() {
		clearTimeout(this.keepTimer);
		this.run += 1;
		this.state = 'idle';
		this.held = null;
		this.shownKey = null;
		this.deps.show(null);
	}

	/** the pointer went down on the divider */
	down() {
		clearTimeout(this.keepTimer);
		this.run += 1;
		this.state = 'down';
	}

	/** the pointer is over the divider (called again while it stays): take the picture ahead of time, at most about once a second */
	hover() {
		clearTimeout(this.keepTimer);

		if (this.state !== 'idle' || this.taking) return;

		if (this.held && Date.now() - this.held.at < REFRESH_MS) return;

		this.taking = true;
		void this.takeAhead();
	}

	/** the pointer left the divider: the picture ahead of time is dropped after a moment */
	leave() {
		clearTimeout(this.keepTimer);
		this.keepTimer = setTimeout(() => (this.held = null), KEEP_MS);
	}

	/** the pointer is `distance` px from where it went down (the largest it has been counts) */
	move(distance: number) {
		if (this.state !== 'down' || !(distance > DRAG_SLOP)) return;

		const key = this.deps.key();
		const mine = this.run;
		const ready = this.held && this.held.key === key ? this.held.shot : null;

		this.held = null;
		this.state = 'aside';

		if (ready) {
			// the picture is in hand: it is on screen and the page steps aside in the same tick, so there is no frame between
			this.shownKey = key;
			this.deps.show(ready);
			this.deps.stepAside();

			return;
		}

		// no picture in hand: the page steps aside NOW. The request is made first, so it reaches the desktop app before the step aside does.
		const asked = this.ask();

		this.shownKey = null;
		this.deps.show(null);
		this.deps.stepAside();
		void asked.then((shot) => {
			if (mine !== this.run || this.state !== 'aside' || !shot || this.deps.key() !== key) return;

			this.shownKey = key;
			this.deps.show(shot);
		});
	}

	/** the page on show changed (another tab, another address): a picture of the old page is dropped, whether in hand or on screen */
	pageChanged(key: string) {
		if (this.held && this.held.key !== key) this.held = null;

		if (this.state === 'aside' && this.shownKey !== null && this.shownKey !== key) {
			this.shownKey = null;
			this.deps.show(null);
		}
	}

	/** the pointer went up (or the drag ended some other way) */
	async up() {
		const was = this.state;
		const mine = this.run;

		if (was === 'down') {
			this.run += 1;
			this.state = 'idle';

			return;
		}

		if (was !== 'aside') return;

		this.state = 'returning';
		this.held = null;

		try {
			await this.deps.bringBack();
		} finally {
			if (mine === this.run) {
				this.shownKey = null;
				this.deps.show(null);
				this.state = 'idle';
			} else if (this.now() === 'down') this.deps.show(null); // a new press began meanwhile and has not moved: the old picture still goes
			// (a new press that already moved owns the picture now)
		}
	}

	/** the picture, or null on a refusal, a failure or a wait that ran out */
	private async ask(): Promise<FreezeShot | null> {
		try {
			return await Promise.race([this.deps.capture(), new Promise<null>((resolve) => setTimeout(() => resolve(null), FREEZE_WAIT_MS))]);
		} catch {
			return null;
		}
	}

	/** the state as it is now (an await may have changed it under a narrowed read) */
	private now(): DividerFreezeState {
		return this.state;
	}

	private async takeAhead() {
		const key = this.deps.key();
		const shot = await this.ask();

		this.taking = false;

		// only kept for the page it is of, and only while no drag has moved
		if (shot && (this.now() === 'idle' || this.now() === 'down') && this.deps.key() === key) this.held = { at: Date.now(), key, shot };
	}
}
