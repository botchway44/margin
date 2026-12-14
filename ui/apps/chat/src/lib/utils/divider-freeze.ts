/**
 * Dragging the side panel's divider while the Browser tab is open (C-384). The live page is a native view that swallows the mouse, so it must step
 * aside while the divider moves. To keep the page looking as it was, a frozen PICTURE of it is shown in its place for the length of the drag:
 *
 *   down            nothing happens (a click is not a drag)
 *   moved > 3 px    the picture is asked for FIRST (the page is still on screen), then the page steps aside
 *   up              the page is placed again; the picture goes only once the page is placed (no blank frame between)
 *
 * The picture is display only: it lives in the page's memory for the length of the drag, never in a store, a chat or a message to the model.
 * Any failure (refused, slow, a bad answer) falls back to what happened before: the page steps aside and the area is blank until release.
 */

/** the pointer must move more than this many pixels before a press counts as a drag (a plain click never flickers) */
export const DRAG_SLOP = 3;
/** how long the desktop app is given for the picture; the desktop app's own limit is a little shorter */
export const FREEZE_WAIT_MS = 1500;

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
	/** the page is taken off the screen (it swallows the mouse) */
	stepAside: () => void;
	/** the page is placed again; resolves once it is placed (and drawn) */
	bringBack: () => Promise<void>;
	/** show this picture in the panel body, or null to remove it */
	show: (shot: FreezeShot | null) => void;
}

export type DividerFreezeState = 'idle' | 'down' | 'capturing' | 'aside' | 'returning';

export class DividerFreeze {
	state: DividerFreezeState = 'idle';
	private run = 0;

	constructor(private readonly deps: DividerFreezeDeps) {}

	/** the panel went away: the picture is dropped now; the page is placed by the owner of the desktop app's rectangle */
	destroy() {
		this.run += 1;
		this.state = 'idle';
		this.deps.show(null);
	}

	/** the pointer went down on the divider */
	down() {
		this.run += 1;
		this.state = 'down';
	}

	/** the page changed under the picture (another tab, another address): it would be of the wrong page, so it goes; the page stays aside until release */
	dropPicture() {
		if (this.state === 'aside') this.deps.show(null);
	}

	/** the pointer is `distance` px from where it went down (the largest it has been counts) */
	async move(distance: number) {
		if (this.state !== 'down' || !(distance > DRAG_SLOP)) return;

		const mine = this.run;

		this.state = 'capturing';

		let shot: FreezeShot | null = null;

		try {
			shot = await Promise.race([this.deps.capture(), new Promise<null>((resolve) => setTimeout(() => resolve(null), FREEZE_WAIT_MS))]);
		} catch {
			shot = null;
		}

		// let go while the picture was coming: the page never stepped aside, so there is nothing to put back
		if (mine !== this.run || this.now() !== 'capturing') return;

		this.deps.show(shot);
		this.state = 'aside';
		this.deps.stepAside();
	}

	/** the pointer went up (or the drag ended some other way) */
	async up() {
		const was = this.state;
		const mine = this.run;

		if (was === 'down' || was === 'capturing') {
			this.run += 1;
			this.state = 'idle';

			return;
		}

		if (was !== 'aside') return;

		this.state = 'returning';

		try {
			await this.deps.bringBack();
		} finally {
			if (mine === this.run) {
				this.deps.show(null);
				this.state = 'idle';
			} else if (this.now() === 'down') this.deps.show(null); // a new press began meanwhile and has not moved: the old picture still goes
			// (a new press that already moved owns the picture now)
		}
	}

	/** the state as it is now (an await may have changed it under a narrowed read) */
	private now(): DividerFreezeState {
		return this.state;
	}
}
