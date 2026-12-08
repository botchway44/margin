'use strict';
// THE one way the app notifies: a macOS notification that belongs to Margin, and a click (or its Show button) that brings the window
// forward and lands on the item. Every place that notifies or bounces the Dock goes through here (schedule updates, the agent browser,
// computer control). Closed-app notifications are the same idea, made by the app itself in notify-only mode (notify-helper.js).
const { parseLink } = require('./deeplink');

/** Restores, shows and focuses the window, also when it is minimised or hidden. Returns false when there is no window. */
function showWindow(win) {
	if (!win || win.isDestroyed()) return false;

	if (win.isMinimized()) win.restore();

	win.show();
	win.focus();

	return true;
}

/** Sends the page to a hash route ("#/open?job=j-1"). Waits for a page that is still loading. */
function goTo(win, hash) {
	if (!win || win.isDestroyed() || !hash) return Promise.resolve(false);

	const go = () => win.webContents.executeJavaScript(`location.hash = ${JSON.stringify(hash)}`).then(() => true, () => false);

	return win.webContents.isLoading() ? new Promise((resolve) => win.webContents.once('did-finish-load', () => go().then(resolve))) : go();
}

/** What a click on a notification does: forward, then the item (a margin:// link) or nothing more. */
async function openFromNotification({ parent, link }) {
	const win = parent && parent();

	if (!showWindow(win)) return false;

	const hash = link ? parseLink(link) : null;

	if (hash) await goTo(win, hash);

	return true;
}

/**
 * @param {{ Notification: any, app: any, parent?: () => any, onLog?: (line: string) => void }} deps
 */
function createNotifier({ Notification, app, parent, onLog = () => {} }) {
	const shown = [];

	/**
	 * `link`: where a click goes. `bounce`: also bounce the Dock. Returns what was shown (for tests and the log).
	 * @param {{ title: string, body?: string, link?: string, silent?: boolean, bounce?: boolean }} options
	 */
	function notify({ title, body = '', link, silent = false, bounce = false }) {
		const record = { title, body, link: link ?? null, shown: false, clicked: false };

		if (Notification && (Notification.isSupported ? Notification.isSupported() : true)) {
			const note = new Notification({ title, body, silent, ...(link ? { actions: [{ type: 'button', text: 'Show' }] } : {}) });
			const open = () => {
				record.clicked = true;
				void openFromNotification({ parent, link }).catch((error) => onLog(`notification click failed: ${error.message}`));
			};

			note.on('show', () => { record.shown = true; });
			note.on('click', open);
			note.on('action', open); // the Show button of a banner sends 'action', not 'click'
			record.note = note;
			note.show();
		}

		if (bounce && app && app.dock && process.platform === 'darwin') app.dock.bounce('informational');

		shown.push(record);

		return record;
	}

	return { notify, shown };
}

module.exports = { createNotifier, openFromNotification, showWindow, goTo };
