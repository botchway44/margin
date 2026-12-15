'use strict';
// The stage: one 1280x800 window that is never shown (show: false), not focusable and placed off every screen. A page view on no window does not lay out and takes no clicks or
// keys, so a view that is not in front of the person lives here instead: a scheduled job's tab, a tab of a chat that is not on screen, a tab behind the one in front.
// It is made when the first view needs it and closed with the last (release). The person's tabs in front and the docked panel never touch it.
const { BrowserWindow } = require('electron');

const STAGE = { width: 1280, height: 800 };

function createStage() {
	let win = null;

	const has = (view) => Boolean(win && !win.isDestroyed() && win.contentView.children.includes(view));

	return {
		has,
		/** The view moves here at the stage's size (a view on a window can only be on one). */
		add(view) {
			if (!win || win.isDestroyed()) {
				win = new BrowserWindow({ ...STAGE, show: false, focusable: false, frame: false, skipTaskbar: true, x: -10000, y: -10000, paintWhenInitiallyHidden: true, webPreferences: { backgroundThrottling: false } });
				win.on('closed', () => (win = null));
			}
			win.contentView.addChildView(view);
			view.setBounds({ x: 0, y: 0, ...STAGE });
		},
		/** The view leaves (to be put on a window); the stage stays. */
		take(view) {
			if (has(view)) win.contentView.removeChildView(view);
		},
		/** The view leaves, and the stage closes when it is the last. */
		release(view) {
			if (!win || win.isDestroyed()) return;
			if (view && has(view)) win.contentView.removeChildView(view);
			if (win.contentView.children.length === 0) win.close();
		},
		dispose() {
			if (win && !win.isDestroyed()) win.destroy();
		}
	};
}

module.exports = { createStage };
