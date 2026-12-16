/**
 * A menu of the panel's chrome (the +, the views button, the tab list, the browser's three-dots menu) floats OVER the page area, and the live page is a native view that is drawn above everything in the chat
 * page. So while any such menu is open over a browser tab, the page is shown as a still picture (the same `freezeFrame` the divider drag uses, utils/divider-freeze.ts), the native view steps aside, and the
 * menu is plain page content above the picture. The area never changes size, so the page is placed again at exactly the same rectangle when the menu closes.
 *
 *   open    the picture is taken first (or was taken ahead, on hover: `prepare`), then the page steps aside and the picture is shown in the same tick. When there is none (a page that is
 *           showing a dialog, a wait that ran out) the area stays blank and `onfailed` says so: the page is hidden only for as long as the menu is open.
 *   close   the page is placed again; the picture goes only once the page is drawn (no blank frame between)
 *
 * The picture is display only: it lives in the page's memory for as long as the menu is open, never in a store, a chat or a message to the model.
 */
import { FREEZE_WAIT_MS, type FreezeShot, KEEP_MS, REFRESH_MS } from './divider-freeze.ts';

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
	/** a picture taken ahead of a menu opening (`prepare`), and whether one is being taken */
	private held: { at: number; key: string; shot: FreezeShot } | null = null;
	/** the page the picture (or the wait for it) is of */
	private key = '';
	private run = 0;
	private taking = false;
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
		this.held = null;
		this.deps.show(null);
		this.deps.onfailed(false);
	}

	/**
	 * A menu opened over the page. The picture is taken BEFORE the page steps aside, never after: stepping aside moves the page's view to another window (the desktop app's `undock`), and a capture
	 * asked for at the same time comes back empty (the desktop app answers "timeout" or "changed"). That race is what showed the "page is hidden" line on a live, loaded page. A picture taken ahead
	 * (`prepare`) is used at once, so the menu does not wait. While the picture is taken the menu is drawn under the live page for a moment (a few frames on an ordinary page).
	 */
	async open(): Promise<void> {
		if (this.aside) return;

		this.aside = true;

		const mine = ++this.run;
		const key = this.deps.key();

		this.key = key;

		const ready = this.held && this.held.key === key && Date.now() - this.held.at < KEEP_MS ? this.held.shot : null;

		this.held = null;

		const shot = ready ?? (await this.ask());

		// closed meanwhile (the menu went away before its picture came)
		if (mine !== this.run || !this.aside) return;

		const now = this.deps.key();

		// the page moved on while the picture was taken: it is not shown (it is of another page); the page steps aside and the line says so
		this.deps.stepAside();

		if (shot && now === key) {
			this.deps.show(shot);
			this.deps.onfailed(false);
		} else {
			this.deps.show(null);
			this.deps.onfailed(true);
		}
	}

	/** The page on show changed while a menu is open (the agent opened a page, another tab was picked, the page went to another address, another chat): a picture of the old page goes, and the line says the page is hidden. */
	pageChanged(key: string) {
		if (!this.aside || key === this.key) return;

		this.key = key;
		this.run++; // a picture still being taken is of the old page
		this.deps.stepAside(); // (the page may not have stepped aside yet: it must never stay over the menu)
		this.deps.show(null);
		this.deps.onfailed(true);
	}

	/** The pointer or the keyboard is on a button that opens a menu: the picture is taken now, while the page is plainly on screen, and used the moment the menu opens. At most about once a second. */
	prepare(): void {
		if (this.aside || this.taking) return;

		if (this.held && Date.now() - this.held.at < REFRESH_MS) return;

		this.taking = true;

		const key = this.deps.key();

		void this.ask().then((shot) => {
			this.taking = false;

			if (shot && !this.aside) this.held = { at: Date.now(), key, shot };
		});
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
