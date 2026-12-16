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
const { verifyParts } = require('./pixels');

const ASK_WORLD = 7183; // the isolated world the ask routes run their page script in (a number of its own: not the page's world 0, not a preload's 999)
const FRAME_TIMEOUT = 2000; // a frame of another origin that does not answer in this time is skipped (an ad frame must not lock every page)
const MAX_FRAMES = 25;
const PICK_LOOK = { bubble: '#1d4ed8', fill: 'rgba(37, 99, 235, 0.12)', grey: '#6b7280', hotFill: 'rgba(37, 99, 235, 0.22)', mark: '#2563eb' }; // the AskMarks tokens (ask-mark = blue-550, bubble = blue-650)
const PICK_IDLE_MS = 45000; // pick mode ends by itself when the chat page has not asked for an event for this long (it reloaded, crashed or closed)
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

/** The runner of the pick layer (browser/pick_layer.js) in the same isolated world as the page script. `next` waits on the layer, so its own limit is longer. */
function createPickScript(layerScript, { timeout = 35000 } = {}) {
	return async function pickScript(wc, action, arg) {
		const code = `(${layerScript})(${JSON.stringify(action)}, ${JSON.stringify(arg ?? null)})`;
		const raw = await withTimeout(wc.executeJavaScriptInIsolatedWorld(ASK_WORLD, [{ code }]), timeout);

		return JSON.parse(raw);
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
function createAsk({ active, capture = null, timing = null, pick: runPick = null, pickIdleMs = PICK_IDLE_MS, script: run, onWords, onShortcut, timeout = ASK_TIMEOUT }) {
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


	// ---- Pick sections (docs/plans/pick-on-live-page.md): a layer in the page's isolated world (browser/pick_layer.js) says what the person picked. The layer is a
	// stranger's neighbour: everything it says is retyped and capped here; its events count only when it marks them trusted (it does so only for real input);
	// the password probe runs at entry, at every pick and again before a card is made; the card's address and title are the TAB's; the comment is never from the page.
	const PICK_KINDS = new Set(['heading', 'paragraph', 'list item', 'row', 'cell', 'card', 'image', 'field label', 'link']);
	const PICK_BLOCKS = 20;
	const PICK_QUOTE = 4000;
	const PICK_WAIT = 20000;
	let pickTab = null; // { wc, was, nonce, pending: Map(id -> { blocks, heading }) }

	const clean = (text, max) => Array.from(String(text).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f​-‏‪-‮⁠-⁤⁦-⁩﻿]/g, '')).slice(0, max).join('');
	const pickRun = (wc, action, arg) => withTimeout(Promise.resolve().then(() => runPick(wc, action, arg)), action === 'next' ? timeout + PICK_WAIT : timeout); // `next` waits on the person

	function pickTarget() {
		const tab = active();

		if (!runPick || !tab || tab.hidden || tab.wc.isDestroyed() || !tabIdentity(tab.wc)) return null;

		return tab.wc;
	}

	async function pickEnd(why) {
		const st = pickTab;

		pickTab = null;
		if (st) {
			clearTimeout(st.idle);
			st.off();
			await pickRun(st.wc, 'stop').catch(() => {});
		}

		return { type: 'ended', why };
	}

	async function pickStart() {
		const wc = pickTarget();

		if (!wc) return { ok: false, reason: 'address' };

		if (pickTab) await pickEnd('restarted');

		const was = mark(wc);

		try {
			if ((await readable(wc)) === 'password') return { ok: false, reason: 'password' };
			if (changed(wc, was)) return { ok: false, reason: 'changed' };
			const nonce = require('node:crypto').randomUUID();
			const out = await pickRun(wc, 'start', { nonce, look: PICK_LOOK });

			if (!out || out.ok !== true) return { ok: false, reason: 'failed' };
			pickTab = { wc, was, nonce, pending: new Map(), off: () => {}, idle: null };
			pickInput(pickTab);
			armIdle(pickTab);

			return { ok: true, nonce };
		} catch {
			return { ok: false, reason: 'failed' };
		}
	}

	/**
	 * The mouse and Escape while picking are taken from the page in the BROWSER process (before-mouse-event, before-input-event): the page's own listeners get none of
	 * them, so it cannot see, stop or fake a pick. Only real input from the browser process reaches the layer (a script's own click() or dispatchEvent never passes here).
	 * The layer is told WHERE the pointer is and where a real left click ended; the wheel and every other key stay the page's own (it must still scroll).
	 */
	function pickInput(st) {
		// a mouse event carries no keys: Shift and Alt are tracked from the key events the browser process sees (a lost key-up is cleared on blur)
		const held = { alt: false, shift: false };
		const forget = () => { held.alt = false; held.shift = false; };
		let chain = Promise.resolve();
		let hoverAt = null;
		let down = false;
		// the browser process sees window pixels; the page looks things up in CSS pixels, so a zoomed page needs the position divided by its zoom
		const css = (v) => {
			const z = typeof st.wc.getZoomFactor === 'function' ? st.wc.getZoomFactor() : 1;

			return (Number(v) || 0) / (Number.isFinite(z) && z > 0 ? z : 1);
		};
		const send = (action, arg) => {
			chain = chain.then(() => (pickTab === st ? pickRun(st.wc, action, arg) : null)).catch(() => {});
		};
		const onMouse = (event, m) => {
			if (pickTab !== st || !m || typeof m.type !== 'string') return;

			if (m.type === 'mouseWheel') return; // the page scrolls as it always does

			event.preventDefault();

			if (m.type === 'mouseMove') {
				const waiting = hoverAt !== null;

				hoverAt = { x: css(m.x), y: css(m.y), alt: held.alt }; // the latest position wins over one still waiting
				if (!waiting) {
					chain = chain.then(() => {
						const at = hoverAt;

						hoverAt = null;

						return at && pickTab === st ? pickRun(st.wc, 'hover', at) : null;
					}).catch(() => {});
				}

				return;
			}

			if (m.button !== 'left') return;

			if (m.type === 'mouseDown') down = true;
			else if (m.type === 'mouseUp' && down) {
				down = false;
				send('click', { x: css(m.x), y: css(m.y), shift: held.shift, alt: held.alt });
			}
		};
		const onKey = (event, input) => {
			if (pickTab !== st || !input) return;
			held.shift = input.key === 'Shift' ? input.type === 'keyDown' : input.shift === true;
			held.alt = input.key === 'Alt' ? input.type === 'keyDown' : input.alt === true;

			if (input.type !== 'keyDown' || input.key !== 'Escape') return;
			event.preventDefault();
			send('escape', null);
		};

		st.wc.on('before-mouse-event', onMouse);
		st.wc.on('before-input-event', onKey);
		st.wc.on('blur', forget);
		st.off = () => {
			st.wc.removeListener('blur', forget);
			st.wc.removeListener('before-mouse-event', onMouse);
			st.wc.removeListener('before-input-event', onKey);
		};
	}

	/** Nobody has asked for an event for a while (the chat page is gone): the page gets its mouse back and the layer goes. */
	function armIdle(st) {
		clearTimeout(st.idle);
		st.idle = setTimeout(() => { if (pickTab === st) void pickEnd('stopped'); }, pickIdleMs);
		if (typeof st.idle.unref === 'function') st.idle.unref();
	}

	const PART_KINDS = new Set(['t', 'n', 'sp', 'lo', 'h']);
	const MAX_PARTS = 40000;
	const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

	/** The parts the layer sends (words with the boxes of their lines), retyped: known kinds, strings cut, numbers finite. */
	function cleanParts(raw) {
		const list = Array.isArray(raw) ? raw.slice(0, MAX_PARTS) : [];
		const out = [];

		for (const p of list) {
			if (!p || typeof p !== 'object' || !PART_KINDS.has(p.k)) continue;

			if (p.k === 't') {
				if (typeof p.v !== 'string' || !Array.isArray(p.rects)) continue;
				const rects = p.rects.slice(0, 400).flatMap((r) => (r && [num(r.l), num(r.t), num(r.r), num(r.b)].every((x) => x !== null) ? [{ b: r.b, l: r.l, r: r.r, t: r.t }] : []));

				if (rects.length) out.push({ fx: p.fx === true, k: 't', rects, v: clean(p.v, PICK_QUOTE) });
			} else if (p.k === 'h') {
				if (typeof p.v === 'string') out.push({ k: 'h', v: clean(p.v, 255) });
			} else out.push({ k: p.k });
		}

		return out;
	}

	function pickBlocks(raw) {
		const list = Array.isArray(raw) ? raw.slice(0, PICK_BLOCKS) : [];

		return list.flatMap((b) => (b && typeof b === 'object' && PICK_KINDS.has(b.kind) ? [{ kind: b.kind, parts: cleanParts(b.parts) }] : []));
	}

	// ---- the pixel read: what the page paints is captured TWICE, apart in time, after its layout has stopped changing, and a run must show text in both
	const T = { gap: 300, settle: 200, settleCap: 1500, capture: 6000, ...(timing || {}) };
	const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
	const sameMetrics = (a, b) => a && b && a.vw === b.vw && a.vh === b.vh && a.scale === b.scale && a.sx === b.sx && a.sy === b.sy;

	/** The window as the page itself reports it now (its own size, scale and scroll), or null. */
	async function metricsOf(wc) {
		try {
			const pr = await script(wc, 'probe');
			const vw = num(pr && pr.width);
			const vh = num(pr && pr.height);

			if (!(vw > 0) || !(vh > 0)) return null;

			return { scale: num(pr.scale) ?? 1, sx: num(pr.scrollX) ?? 0, sy: num(pr.scrollY) ?? 0, vh, vw };
		} catch {
			return null;
		}
	}

	/** Waits until the window has not changed its size, scale or scroll for a moment (a menu closing resizes the page): the metrics, or null if it never settles. */
	async function settled(wc) {
		const start = Date.now();
		let last = await metricsOf(wc);
		let since = Date.now();

		while (last) {
			if (Date.now() - since >= T.settle) return last;
			if (Date.now() - start > T.settleCap) return null;
			await sleep(Math.min(60, Math.max(5, T.settle / 3)));
			const now = await metricsOf(wc);

			if (!sameMetrics(last, now)) since = Date.now();
			last = now;
		}

		return null;
	}

	/** The capture of the window as a frame for pixels.js, or null: no capture, a late one, or a bitmap that is not the window the page reported. */
	async function viewFrame(wc, m) {
		if (!capture || !m) return null;

		try {
			const shot = await withTimeout(Promise.resolve(capture.viewport(wc)), T.capture);

			if (!shot || !(shot.width > 0) || !(shot.height > 0) || !shot.data || shot.data.length < shot.width * shot.height * 4) return null;
			const kx = shot.width / m.vw;
			const ky = shot.height / m.vh;

			if (Math.abs(kx - ky) / kx > 0.02) return null; // the picture is not of the window the page said it was

			return { cssH: m.vh, cssW: m.vw, data: shot.data, height: shot.height, ox: 0, oy: 0, width: shot.width };
		} catch {
			return null;
		}
	}

	/** The layer's own drawing (outlines, bubbles, the grey frame) in window CSS pixels: left out of what is judged. */
	async function layerArt(st) {
		if (!st || pickTab !== st) return [];

		try {
			const out = await pickRun(st.wc, 'art');

			return Array.isArray(out && out.rects) ? out.rects.slice(0, 300).flatMap((r) => (r && [num(r.l), num(r.t), num(r.r), num(r.b)].every((x) => x !== null) ? [{ b: r.b, l: r.l, r: r.r, t: r.t }] : [])) : [];
		} catch {
			return [{ b: Infinity, l: -Infinity, r: Infinity, t: -Infinity }]; // cannot tell what it drew: all of it counts as covered
		}
	}

	/**
	 * Everything the pixel read needs, or a reason it cannot be done: the window settled, the layer's art, a first capture of the window, (for a whole page) a capture of the page,
	 * a pause, a second capture, and the window checked again each time. { changing: true } when the page kept changing or the pictures do not match it.
	 */
	async function readFrames(wc, st, clip) {
		const m0 = await settled(wc);

		if (!m0) return { changing: true };
		const art1 = await layerArt(st);
		const first = await viewFrame(wc, m0);
		let page = null;

		if (clip && capture && capture.page && first) {
			try {
				const shot = await withTimeout(Promise.resolve(capture.page(wc, clip)), T.capture * 2);

				if (shot && shot.width > 0 && shot.height > 0 && shot.data && shot.data.length >= shot.width * shot.height * 4) page = { cssH: shot.cssH, cssW: shot.cssW, data: shot.data, height: shot.height, ox: 0, oy: 0, width: shot.width };
			} catch {
				page = null;
			}
		}

		if (!sameMetrics(m0, await metricsOf(wc))) return { changing: true };
		await sleep(T.gap);
		const second = await viewFrame(wc, m0);
		const m2 = await metricsOf(wc);
		const art2 = await layerArt(st);

		if (!sameMetrics(m0, m2)) return { changing: true };

		return { mask: [...art1, ...art2], metrics: m0, sets: [{ page, view: first }, { page, view: second }] };
	}

	/** The next thing the layer says, retyped: { type: 'pending'|'drop'|'bubble'|'changed'|'exit'|'ended'|'password'|'idle', ... }. */
	async function pickNext() {
		const st = pickTab;

		if (!st) return { type: 'ended', why: 'stopped' };
		if (st.wc.isDestroyed() || changed(st.wc, st.was)) return pickEnd('navigated');

		let ev;

		clearTimeout(st.idle); // a call that waits on the person is not idleness

		try {
			ev = await pickRun(st.wc, 'next', { wait: PICK_WAIT });
		} catch {
			return pickEnd('failed');
		}

		if (pickTab === st) armIdle(st);

		if (pickTab !== st) return { type: 'ended', why: 'stopped' };
		if (changed(st.wc, st.was)) return pickEnd('navigated');
		if (!ev || typeof ev !== 'object' || ev.trusted !== true || typeof ev.type !== 'string') return { type: 'idle' };
		const id = typeof ev.id === 'string' && ev.id.length <= 64 ? ev.id : null;

		if (ev.type === 'pick' && id) {
			// a password box that appeared since the last look wins, and nothing the layer read is kept
			if (!(await clearToRead(st.wc))) {
				await pickEnd('password');

				return { type: 'password' };
			}

			const blocks = pickBlocks(ev.blocks);

			if (!blocks.length) return { type: 'idle' };
			const parts = blocks.flatMap((b) => [...b.parts, { k: 'n' }]);
			// WHAT IS PAINTED decides (pixels.js): the window is captured twice, with the layer showing (its own drawing is left out), and only runs that show text in both are kept
			const read = await readFrames(st.wc, st, null);

			if (pickTab !== st) return { type: 'ended', why: 'stopped' };

			if (read.changing) {
				await pickRun(st.wc, 'drop', { id }).catch(() => {});

				return { type: 'note', note: 'changing' };
			}

			// the boxes were measured at the click: the window must still be the one they were measured in
			if (num(ev.vw) !== read.metrics.vw || num(ev.vh) !== read.metrics.vh || (num(ev.scrollX) ?? 0) !== read.metrics.sx || (num(ev.scrollY) ?? 0) !== read.metrics.sy) {
				await pickRun(st.wc, 'drop', { id }).catch(() => {});

				return { type: 'note', note: 'changing' };
			}

			const seen = verifyParts(parts, read.sets, { mask: read.mask, scrollX: read.metrics.sx, scrollY: read.metrics.sy });

			if (!seen.text.trim()) {
				await pickRun(st.wc, 'drop', { id }).catch(() => {});

				return { type: 'note', note: seen.unverified > 0 && seen.dropped === 0 ? 'unseen' : 'covered' };
			}

			const kinds = [...new Set(blocks.map((b) => b.kind))];

			st.pending.set(id, { cut: seen.cut || blocks.length >= PICK_BLOCKS, heading: typeof ev.heading === 'string' ? clean(ev.heading, 200) : '', kind: kinds.length === 1 && blocks.length === 1 ? kinds[0] : 'sections', text: clean(seen.text, PICK_QUOTE) });

			return { type: 'pending', id, kind: blocks.length > 1 ? 'sections' : blocks[0].kind, count: blocks.length, leftOut: seen.dropped + seen.unverified, partial: seen.unverified > 0, preview: clean(seen.text.replace(/\s+/g, ' ').trim(), 160) };
		}

		if (ev.type === 'drop' && id) {
			st.pending.delete(id);

			return { type: 'drop', id };
		}

		if ((ev.type === 'bubble' || ev.type === 'changed') && id) return { type: ev.type, id };
		if (ev.type === 'exit') return pickEnd('exit').then(() => ({ type: 'exit' }));
		if (ev.type === 'ended') return pickEnd(ev.why === 'removed' ? 'removed' : 'stopped');

		return { type: 'idle' };
	}

	/** The words of one pending pick as a card's data, or why not. Probes the page again first. */
	async function pickCommit(args) {
		const st = pickTab;
		const id = args && typeof args.id === 'string' ? args.id : '';
		const one = st && st.pending.get(id);

		if (!st || !one) return { ok: false, reason: 'failed' };
		if (changed(st.wc, st.was)) {
			await pickEnd('navigated');

			return { ok: false, reason: 'changed' };
		}

		if (!(await clearToRead(st.wc))) {
			await pickEnd('password');

			return { ok: false, reason: 'password' };
		}

		const who = tabIdentity(st.wc);

		if (!who) return { ok: false, reason: 'address' };
		const text = one.text.replace(/\n{3,}/g, '\n\n');

		if (!text.trim()) return { ok: false, reason: 'empty' };
		st.pending.delete(id);

		return { ok: true, text, cut: one.cut || Array.from(one.text).length >= PICK_QUOTE, kind: one.kind, heading: one.heading, title: who.title, url: who.url };
	}

	async function pickMarks(args) {
		const st = pickTab;

		if (!st) return { ok: false };
		const list = Array.isArray(args && args.marks) ? args.marks.slice(0, 60) : [];
		const marks = list.flatMap((m) => (m && typeof m.id === 'string' && Number.isInteger(m.n) ? [{ id: m.id, n: m.n }] : []));
		const hot = args && typeof args.hot === 'string' ? args.hot : null;

		try {
			await pickRun(st.wc, 'marks', { marks, hot });
		} catch {
			return { ok: false };
		}

		return { ok: true };
	}

	/** Take the pending pick back (the person pressed Escape or Cancel in Margin's own bar). */
	async function pickDrop(args) {
		const st = pickTab;
		const id = args && typeof args.id === 'string' ? args.id : '';

		if (!st) return { ok: false };
		st.pending.delete(id);
		try {
			await pickRun(st.wc, 'drop', { id });
		} catch {
			return { ok: false };
		}

		return { ok: true };
	}

	/** Where a pick (pending or a card) is in the page now, in page CSS px, for the comment box next to it; { ok: false } when it is gone. */
	async function pickRect(args) {
		const st = pickTab;
		const id = args && typeof args.id === 'string' && args.id.length <= 64 ? args.id : '';

		if (!st || !id || st.wc.isDestroyed() || changed(st.wc, st.was)) return { ok: false };

		try {
			const out = await pickRun(st.wc, 'rect', { id });
			const r = out && out.rect;

			return out && out.ok === true && r && [r.l, r.t, r.r, r.b, out.vw, out.vh].every((v) => num(v) !== null) ? { ok: true, rect: { b: r.b, l: r.l, r: r.r, t: r.t }, vh: out.vh, vw: out.vw } : { ok: false };
		} catch {
			return { ok: false };
		}
	}

	async function pickStop() {
		await pickEnd('stopped');

		return { ok: true };
	}

	/** This whole page as words (no picture): the visible blocks in order with their headings, cut at the quote cap. */
	async function pickWhole() {
		const wc = pickTarget();

		if (!wc) return { ok: false, reason: 'address' };
		const was = mark(wc); // taken before the first wait: a page that moves while it answers is another page

		try {
			const probe = await script(wc, 'probe');

			if (probe && probe.password === true) return { ok: false, reason: 'password' };
			if (!(await settled(wc))) return { ok: false, reason: 'changing' }; // the layout (a menu closing, a resize) has stopped before the words are read
			const reply = await pickRun(wc, 'whole', { max: PICK_QUOTE });
			const parts = cleanParts(reply && reply.parts);
			const sx = num(reply && reply.scrollX) ?? 0;
			const sy = num(reply && reply.scrollY) ?? 0;
			const clip = capture && capture.page ? wholePageClip(probe || {}) : null;
			// WHAT IS PAINTED decides (pixels.js): the window and the page from the top are captured (the window twice, apart in time) once the layout has settled
			const read = await readFrames(wc, pickTab && pickTab.wc === wc ? pickTab : null, clip);

			if (read.changing || num(reply && reply.vw) !== read.metrics.vw || num(reply && reply.vh) !== read.metrics.vh || sx !== read.metrics.sx || sy !== read.metrics.sy) return { ok: false, reason: 'changing' };
			const frames = read.sets;

			if (!(await clearToRead(wc))) return { ok: false, reason: 'password' };
			if (changed(wc, was)) return { ok: false, reason: 'changed' };
			const who = tabIdentity(wc);

			if (!who) return { ok: false, reason: 'address' };
			const seen = verifyParts(parts, frames, { mask: read.mask, scrollX: sx, scrollY: sy });
			const text = clean(seen.text, PICK_QUOTE);

			if (!text.trim()) return { ok: false, reason: seen.unverified > 0 && seen.dropped === 0 ? 'unseen' : 'empty' };
			const checkedHeight = frames[0].page ? Math.round(frames[0].page.cssH) : Math.round(read.metrics.vh || 0);

			return { ok: true, text, cut: seen.cut || Boolean(reply.cut) || Array.from(seen.text).length > PICK_QUOTE, leftOut: seen.dropped + seen.unverified, partial: seen.unverified > 0, checkedHeight, title: who.title, url: who.url };
		} catch {
			return { ok: false, reason: 'failed' };
		}
	}

	async function shortcut() {
		const tab = active();

		if (!tab || tab.hidden || tab.wc.isDestroyed() || !tab.wc.isFocused()) return onShortcut();

		return onWords(await askSelection());
	}

	/** Is the person picking sections of the page right now? (The model's clicks, pointer moves and keys wait until they are done.) */
	const picking = () => pickTab !== null;

	return { askSelection, clearToRead, picking, menuWords, pickCommit, pickDrop, pickMarks, pickNext, pickRect, pickStart, pickStop, pickWhole, pinWords, shortcut, track, mark, changed };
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

module.exports = { createPickScript, MARKUP_MAX_HEIGHT, MARKUP_MAX_PIXELS, MARKUP_MAX_WIDTH, createAsk, createAskScript, pictureCssSize, tabIdentity, wholePageClip };
