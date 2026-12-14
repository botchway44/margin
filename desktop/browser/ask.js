// Ask about the live browser (docs/plans/select-and-ask.md 3.8). Three ways in, one rule: what leaves a page is ONLY the words the person selected (clipped to
// 4,000), with the address and title the TAB knows (never the page's own claim of them), and only for a web address. A page with a password box gives nothing
// at all: no words, not even a probe of its selection. The page cannot reach this: it gets no preload and no bridge, and its own idea of "the selection" is
// only ever its own words, which are untrusted data anyway.
//   askSelection   the Ask menu's "Selected words" (the page script's `selection` action, after a password probe)
//   menuWords      the right-click item: the browser process's own copy of the selection (`params.selectionText`), after the same probe
//   pinWords       the right-click "Pin Selected Words": the browser's copy of the selection, after the same probe
//   shortcut       the Edit menu's Shift+Cmd+A (a focused live page swallows keys, a menu accelerator it cannot): the live view when it has focus, else the chat page
// Nothing here takes a picture; the area and whole-page captures are the controller's own (markupCapture, hidden in place and never reloaded).
const { pageWordsOf, pinWordsOf } = require('./pin-words');

const ASK_WORLD = 7183; // the isolated world the ask routes run their page script in (a number of its own: not the page's world 0, not a preload's 999)
const FRAME_TIMEOUT = 2000; // a frame of another origin that does not answer in this time is skipped (an ad frame must not lock every page)
const MAX_FRAMES = 25;
const ASK_TIMEOUT = 8000; // a page that does not answer in this time gives nothing (the lock fails closed)

/** `promise`, or a rejection after `ms`: a page stuck in a loop must not make the lock look open. */
function withTimeout(promise, ms) {
	let timer;
	const late = new Promise((_, reject) => {
		timer = setTimeout(() => reject(new Error('timeout: the page did not answer')), ms);
	});

	return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/**
 * The runner of the page script for the ask routes (the probe, the selection, the context). It runs in an ISOLATED world: the page shares the DOM but not the
 * JavaScript objects, so it cannot replace the script's `JSON.stringify` or `querySelectorAll` to switch the password lock off, and cannot see what the script
 * answers. It rejects (so the caller reads nothing) on a timeout, an error, or an answer that is not JSON.
 */
function createAskScript(pageScript, { timeout = ASK_TIMEOUT, frameTimeout = FRAME_TIMEOUT } = {}) {
	return async function askScript(wc, action, arg) {
		const code = `(${pageScript})(${JSON.stringify(action)}, ${JSON.stringify(arg ?? null)})`;
		const raw = await withTimeout(wc.executeJavaScriptInIsolatedWorld(ASK_WORLD, [{ code }]), timeout);
		const out = JSON.parse(raw);

		// a password box in a frame of ANOTHER origin cannot be looked into from the page script (the browser forbids it), so it is asked from here, per frame
		if (out && out.password !== true && (await frameHasPassword(wc, pageScript, frameTimeout))) return LOCKED[action] ?? { password: true };

		return out;
	};
}

/** What each route answers on a password page (the same shapes page_script.js gives). */
const LOCKED = {
	context: { marks: [], password: true, selection: '', title: '', url: '' },
	probe: { password: true },
	selection: { password: true, text: '' }
};

/**
 * Whether a frame of another origin than the tab's holds a password box. Electron has no isolated world for a single frame, so the READ-ONLY probe (the page script's
 * `probe` action: no marks, no words) runs in the frame's own world: a benign login frame (a sign-in or payment form from another site) is found, a frame built to
 * hide its own box from us is not (it is the frame's page that would be giving its own secret away; docs/SECURITY.md). A frame that does not answer in time is skipped.
 */
async function frameHasPassword(wc, pageScript, timeout) {
	const frames = wc.mainFrame && wc.mainFrame.framesInSubtree;

	if (!Array.isArray(frames) || frames.length < 2) return false;

	const originOf = (url) => {
		try {
			return new URL(url).origin;
		} catch {
			return null;
		}
	};
	const here = originOf(wc.getURL());
	// the boolean is built INSIDE the frame and only `true` is accepted back: a hostile frame's reply is never parsed here, whatever its size or type
	const code = `(function () { try { return JSON.parse((${pageScript})("probe", null)).password === true; } catch (e) { return false; } })()`;
	const others = frames.filter((f) => f !== wc.mainFrame && typeof f.executeJavaScript === 'function' && (here === null || originOf(f.url) !== here)).slice(0, MAX_FRAMES);
	const answers = await Promise.all(others.map((f) => withTimeout(Promise.resolve().then(() => f.executeJavaScript(code)), timeout).then((raw) => raw === true, () => false)));

	return answers.some(Boolean);
}

/**
 * `active()` is { wc, hidden } for the tab the person is looking at, or null; `script(wc, action, arg)` runs the page script and gives its parsed answer;
 * `onWords(payload)` tells the chat page what the live view gave ({ ok: true, text, title, url } or { ok: false, reason }); `onShortcut()` tells it to use its own selection.
 */
function createAsk({ active, script: run, onWords, onShortcut, timeout = ASK_TIMEOUT }) {
	const script = (wc, action, arg) => withTimeout(Promise.resolve().then(() => run(wc, action, arg)), timeout);
	// Navigation tracking (review of #740 R2): a page that moves, or changes its address in page, between a mark and its answer must not have page A's picture
	// or address paired with page B's words. `track` is called once for each tab; `mark` notes the address and the count; `changed` says if either moved.
	const navs = new WeakMap();

	function track(wc) {
		const bump = () => navs.set(wc, (navs.get(wc) ?? 0) + 1);

		wc.on('did-navigate', bump);
		wc.on('did-navigate-in-page', (_event, _url, isMainFrame) => { if (isMainFrame !== false) bump(); }); // a hash change inside an embedded frame is not the page moving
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
	async function menuWords(wc, params, clear) {
		// a selection inside a frame is the frame's words, and the card would name the top page: only the main frame is asked about
		if (!params || !params.frame || params.frame.parent) return null;

		const words = pageWordsOf(params && params.selectionText, wc.getURL(), wc.getTitle());

		if (!words) return null;

		return gate(wc, words, clear);
	}

	/** One probe for a right-click: true when nothing says password (a page that does not answer is not clear). Pass the answer to menuWords and pinWords. */
	async function clearToRead(wc) {
		try {
			return (await readable(wc)) !== 'password';
		} catch {
			return false;
		}
	}

	async function gate(wc, words, clear) {
		if (clear !== undefined) return clear ? words : null;

		return (await clearToRead(wc)) ? words : null;
	}

	/**
	 * The words for the "Pin Selected Words" item (docs/plans/pins.md): the same password probe as the Ask items (a password page, or a page that does not answer,
	 * gives nothing), without the frame rule pins have always had. The probe runs in the isolated world, so the page cannot switch it off.
	 */
	async function pinWords(wc, params, clear) {
		const words = pinWordsOf(params && params.selectionText, wc.getURL(), wc.getTitle());

		return words ? gate(wc, words, clear) : null;
	}

	async function shortcut() {
		const tab = active();

		if (!tab || tab.hidden || tab.wc.isDestroyed() || !tab.wc.isFocused()) return onShortcut();

		return onWords(await askSelection());
	}

	return { askSelection, clearToRead, menuWords, pinWords, shortcut, track, mark, changed };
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
const MARKUP_MAX_PIXELS = 36_000_000; // and the picture's own pixels (CSS size times the screen's scale, squared) never pass this: 6,000 x 6,000 at 2x would be 144 million
const MARKUP_MAX_SCALE = 8; // a screen scale above this is refused (no picture), never clamped: the caps below are in device pixels at the REAL scale
const MARKUP_MAX_WIDTH = 6000; // and one wider than this (a page can say its scrollWidth is 100,000: Chromium would draw all of it in the app's process)

/**
 * The part of a page a whole-page picture draws, from the page's own measures: capped in both directions; null when a measure is not a positive finite number
 * (a page lying about its size gets no picture, rather than a guess).
 */
function wholePageClip(probe) {
	const sizes = [probe.width, probe.height, probe.pageWidth, probe.pageHeight];

	if (!sizes.every((v) => typeof v === 'number' && Number.isFinite(v) && v > 0)) return null;

	// the REAL scale: a page that says more than 8 gets no picture (clamping to 8 would make the pixel and texture caps below hold for a scale the capture does not use)
	if (typeof probe.scale === 'number' && probe.scale > MARKUP_MAX_SCALE) return null;

	const scale = typeof probe.scale === 'number' && Number.isFinite(probe.scale) && probe.scale >= 1 ? probe.scale : 1;
	const wide = Math.max(probe.pageWidth, probe.width);
	const high = Math.max(probe.pageHeight, probe.height);
	const width = Math.max(1, Math.min(wide, MARKUP_MAX_WIDTH, Math.floor(16384 / scale))); // and no wider than one GPU texture in device pixels
	const room = Math.floor(MARKUP_MAX_PIXELS / (scale * scale * width)); // the tallest picture that fits the pixel budget at this width
	const tall = Math.max(1, Math.min(high, MARKUP_MAX_HEIGHT, room));

	return { cut: wide > width || high > tall, height: tall, width };
}

module.exports = { MARKUP_MAX_HEIGHT, MARKUP_MAX_PIXELS, MARKUP_MAX_WIDTH, createAsk, createAskScript, pictureCssSize, tabIdentity, wholePageClip };
