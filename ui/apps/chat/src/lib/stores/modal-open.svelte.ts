/**
 * Whether a modal (a dialog, an alert dialog or a drawer) is open over the window. Their scrims are portalled straight into
 * `document.body`, so watching the body's own children (not the whole tree) is enough and costs almost nothing.
 *
 * What it is for: a canvas chart that sits under the scrim keeps drawing sixty frames a second for nobody to see, and the whole
 * window repaints with it (2026-12-11: the window flickered while a dialog was open over the Model activity chart; the chart is a page now, and any modal opened over it stops it). Such a thing stops
 * while `modalOpen.open` is true.
 */
const SCRIM = '[data-slot="dialog-overlay"], [data-slot="alert-dialog-overlay"], [data-slot="drawer-overlay"]';

class ModalOpenStore {
	open = $state(false);
	private check = () => {
		this.open = document.body.querySelector(SCRIM) !== null;
	};
	private observer: MutationObserver | undefined;

	private watchers = 0;

	/** Start watching (counted: the first caller starts it, the last one's cleanup stops it). Returns the cleanup. */
	watch(): () => void {
		if (this.watchers++ === 0) {
			this.observer = new MutationObserver(this.check);
			this.observer.observe(document.body, { childList: true });
			this.check();
		}

		return () => {
			if (--this.watchers > 0) return;

			this.observer?.disconnect();
			this.observer = undefined;
			this.open = false;
		};
	}
}

export const modalOpen = new ModalOpenStore();
