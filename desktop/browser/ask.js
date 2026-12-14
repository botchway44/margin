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
	// Navigation tracking (review of #740 R2): a page that moves, or changes its address in page, between a mark and its answer must not have page A's picture
	// or address paired with page B's words. `track` is called once for each tab; `mark` notes the address and the count; `changed` says if either moved.
	const navs = new WeakMap();

	function track(wc) {
		const bump = () => navs.set(wc, (navs.get(wc) ?? 0) + 1);

		wc.on('did-navigate', bump);
		wc.on('did-navigate-in-page', bump);
	}

	const mark = (wc) => ({ n: navs.get(wc) ?? 0, url: wc.getURL() });
	const changed = (wc, was) => wc.isDestroyed() || (navs.get(wc) ?? 0) !== was.n || wc.getURL() !== was.url;

	/** A visible tab with a web address and no password box, or the reason it is not one. */
	async function readable(wc) {
		const probe = await script(wc, 'probe');

		return probe && probe.password === true ? 'password' : null;
	}

	async function askSelection() {
		const tab = active();

		if (!tab || tab.hidden || tab.wc.isDestroyed()) return { ok: false, reason: 'address' };

		try {
			const was = mark(tab.wc);

			if ((await readable(tab.wc)) === 'password') return { ok: false, reason: 'password' };
			const reply = await script(tab.wc, 'selection');

			// a password box that appeared since the probe still wins
			if (!reply || reply.password === true) return { ok: false, reason: 'password' };

			// the page moved while it answered: its words belong to another page than the address we would name
			if (changed(tab.wc, was)) return { ok: false, reason: 'changed' };
			const words = pageWordsOf(reply.text, was.url, tab.wc.getTitle());

			if (words) return { ok: true, ...words };

			return { ok: false, reason: typeof reply.text === 'string' && reply.text.trim() ? 'address' : 'empty' };
		} catch {
			return { ok: false, reason: 'failed' };
		}
	}

	/** The words for the right-click item, or null (no words, not a web page, a password box, or the page did not answer). */
	async function menuWords(wc, params) {
		// a selection inside a frame is the frame's words, and the card would name the top page: only the main frame is asked about
		if (params && params.frame && params.frame.parent) return null;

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

	return { askSelection, menuWords, shortcut, track, mark, changed };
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

/** The address and title of a tab for a card made from a picture: the TAB's own (never the page's claim), and only for a web address; null otherwise. */
function tabIdentity(wc) {
	const words = pageWordsOf('x', wc.getURL(), wc.getTitle());

	return words ? { title: words.title, url: words.url } : null;
}

const MARKUP_MAX_HEIGHT = 6000; // a whole page taller than this is cut, and says so
const MARKUP_MAX_WIDTH = 6000; // and one wider than this (a page can say its scrollWidth is 100,000: Chromium would draw all of it in the app's process)

/**
 * The part of a page a whole-page picture draws, from the page's own measures: capped in both directions; null when a measure is not a positive finite number
 * (a page lying about its size gets no picture, rather than a guess).
 */
function wholePageClip(probe) {
	const sizes = [probe.width, probe.height, probe.pageWidth, probe.pageHeight];

	if (!sizes.every((v) => typeof v === 'number' && Number.isFinite(v) && v > 0)) return null;

	const wide = Math.max(probe.pageWidth, probe.width);
	const high = Math.max(probe.pageHeight, probe.height);
	const width = Math.min(wide, MARKUP_MAX_WIDTH);
	const height = Math.min(high, MARKUP_MAX_HEIGHT);

	return { cut: wide > width || high > height, height, width };
}

module.exports = { MARKUP_MAX_HEIGHT, MARKUP_MAX_WIDTH, createAsk, pictureCssSize, tabIdentity, wholePageClip };
