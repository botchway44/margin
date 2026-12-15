/**
 * A menu of the panel's chrome (the +, the views button, the tab list, the browser's three-dots menu) floats OVER the page area, and the live page is a native view that is drawn above everything in the chat
 * page. So while any such menu is open over a browser tab, the page is shown as a still picture (the same `freezeFrame` the divider drag uses, utils/divider-freeze.ts), the native view steps aside, and the
 * menu is plain page content above the picture. The area never changes size, so the page is placed again at exactly the same rectangle when the menu closes.
 *
 *   open    the picture is asked for, and the page steps aside AT ONCE (it must not stay over the menu); the picture is shown the moment it arrives. When there is none (a refusal, a page
 *           that is loading or showing a dialog, a wait that ran out) the area stays blank and `onfailed` says so: the page is hidden only for as long as the menu is open.
 *   close   the page is placed again; the picture goes only once the page is drawn (no blank frame between)
 *
 * The picture is display only: it lives in the page's memory for as long as the menu is open, never in a store, a chat or a message to the model.
 */
import { FREEZE_WAIT_MS, type FreezeShot } from './divider-freeze.ts';

export interface MenuStillDeps {
	/** ask the desktop app for the picture of the page on show; null when it refuses or cannot */
	capture: () => Promise<FreezeShot | null>;
	/** what page is on show now (its tab and address): a picture is only ever used for the page it is of */
	key: () => string;
	/** the page is taken off the screen */
	stepAside: () => void;
	/** the page is placed again; resolves once it is placed (and drawn) */
	bringBack: () => Promise<void>;
	/** show this picture in the page area, or null to remove it */
	show: (shot: FreezeShot | null) => void;
	/** no picture could be had: the page is hidden while the menu is open */
	onfailed: (failed: boolean) => void;
}

export class MenuStill {
	private aside = false;
	/** the page the picture (or the wait for it) is of */
	private key = '';
	private run = 0;
	private timer: ReturnType<typeof setTimeout> | undefined;

	get isAside(): boolean {
		return this.aside;
	}

	/** the last menu closed (or the page it was over went away) */
	async close(): Promise<void> {
		if (!this.aside) return;

		this.aside = false;

		const mine = ++this.run;

		try {
			await this.deps.bringBack();
		} finally {
			if (mine === this.run) {
				this.deps.show(null);
				this.deps.onfailed(false);
			}
		}
	}

	constructor(private readonly deps: MenuStillDeps) {}

	/** the panel went away: nothing is kept (the owner of the desktop app's rectangle places the page) */
	destroy() {
		clearTimeout(this.timer);
		this.run++;
		this.aside = false;
		this.deps.show(null);
		this.deps.onfailed(false);
	}

	/** a menu opened over the page */
	async open(): Promise<void> {
		if (this.aside) return;

		this.aside = true;

		const mine = ++this.run;
		const key = this.deps.key();

		this.key = key;
		// the request is made first, so it reaches the desktop app before the step aside does
		const asked = this.ask();

		this.deps.show(null);
		this.deps.onfailed(false);
		this.deps.stepAside();

		const shot = await asked;

		// closed meanwhile, or the page moved on (pageChanged has already said so)
		if (mine !== this.run || !this.aside) return;

		if (this.deps.key() !== key) {
			// the picture is of another page than the one on show now: never shown, and the blank area says why
			this.deps.show(null);
			this.deps.onfailed(true);

			return;
		}

		if (shot) this.deps.show(shot);
		else this.deps.onfailed(true);
	}

	/** The page on show changed while a menu is open (the agent opened a page, another tab was picked, the page went to another address, another chat): a picture of the old page goes, and the line says the page is hidden. */
	pageChanged(key: string) {
		if (!this.aside || key === this.key) return;

		this.key = key;
		this.run++; // a picture still being taken is of the old page
		this.deps.show(null);
		this.deps.onfailed(true);
	}

	private async ask(): Promise<FreezeShot | null> {
		clearTimeout(this.timer);

		try {
			return await Promise.race([this.deps.capture(), new Promise<null>((resolve) => (this.timer = setTimeout(() => resolve(null), FREEZE_WAIT_MS)))]);
		} catch {
			return null;
		} finally {
			clearTimeout(this.timer);
		}
	}
}
