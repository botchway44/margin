// Ask about the live browser (docs/plans/select-and-ask.md 3.8). Three ways in, one rule: what leaves a page is ONLY the words the person selected (clipped to
// 4,000), with the address and title the TAB knows (never the page's own claim of them), and only for a web address. A page with a password box gives nothing
// at all: no words, not even a probe of its selection. The page cannot reach this: it gets no preload and no bridge, and its own idea of "the selection" is
// only ever its own words, which are untrusted data anyway.
//   askSelection   the Ask menu's "Selected words" (the page script's `selection` action, after a password probe)
//   menuWords      the right-click item: the browser process's own copy of the selection (`params.selectionText`), after the same probe
//   shortcut       the Edit menu's Shift+Cmd+A (a focused live page swallows keys, a menu accelerator it cannot): the live view when it has focus, else the chat page
// Nothing here takes a picture; the area and whole-page captures are the controller's own (markupCapture, hidden in place and never reloaded).
const { pageWordsOf } = require('./pin-words');

/**
 * `active()` is { wc, hidden } for the tab the person is looking at, or null; `script(wc, action, arg)` runs the page script and gives its parsed answer;
 * `onWords(payload)` tells the chat page what the live view gave ({ ok: true, text, title, url } or { ok: false, reason }); `onShortcut()` tells it to use its own selection.
 */
function createAsk({ active, script, onWords, onShortcut }) {
	/** A visible tab with a web address and no password box, or the reason it is not one. */
	async function readable(wc) {
		const probe = await script(wc, 'probe');

		return probe && probe.password === true ? 'password' : null;
	}

	async function askSelection() {
		const tab = active();

		if (!tab || tab.hidden || tab.wc.isDestroyed()) return { ok: false, reason: 'address' };

		try {
			if ((await readable(tab.wc)) === 'password') return { ok: false, reason: 'password' };
			const reply = await script(tab.wc, 'selection');

			// a password box that appeared since the probe still wins
			if (!reply || reply.password === true) return { ok: false, reason: 'password' };
			const words = pageWordsOf(reply.text, tab.wc.getURL(), tab.wc.getTitle());

			if (words) return { ok: true, ...words };

			return { ok: false, reason: typeof reply.text === 'string' && reply.text.trim() ? 'address' : 'empty' };
		} catch {
			return { ok: false, reason: 'failed' };
		}
	}

	/** The words for the right-click item, or null (no words, not a web page, a password box, or the page did not answer). */
	async function menuWords(wc, params) {
		const words = pageWordsOf(params && params.selectionText, wc.getURL(), wc.getTitle());

		if (!words) return null;

		try {
			return (await readable(wc)) === 'password' ? null : words;
		} catch {
			return null;
		}
	}

	async function shortcut() {
		const tab = active();

		if (!tab || tab.hidden || tab.wc.isDestroyed() || !tab.wc.isFocused()) return onShortcut();

		return onWords(await askSelection());
	}

	return { askSelection, menuWords, shortcut };
}

/**
 * The page's size in CSS pixels that a captured picture shows, so a box on the picture (a fraction of it) lands on the same part of the page. A whole-page capture is
 * drawn at scale 1, so its size is the clip. A viewport capture is the part of the view the window really shows: when the window is taller than the screen the
 * picture is shorter than the page's own `innerHeight`, so the height is taken from the picture (at the width's scale), never assumed.
 */
function pictureCssSize({ mode, shot, probe }) {
	if (mode === 'page') return { width: shot.css.width, height: shot.css.height };

	const width = probe.width;

	return { width, height: Math.round((shot.height * width) / shot.width) };
}

module.exports = { createAsk, pictureCssSize };
