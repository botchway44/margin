'use strict';
// Answers the pop-up dialogs (alert, confirm, prompt, leave-this-page) a page opens while an agent action runs, so the page never hangs until the action times out (C-389).
//
// A dialog answered through the debugger (Page.handleJavaScriptDialog) unblocks the page, but Electron's NATIVE sheet ("hello from the page" with a blue OK) stays on the person's screen
// until they click it, even after the tab closes (measured: the app's window count goes up by two and never comes back; Electron's dialog manager cannot cancel a sheet). So while the guard
// is armed, alert, confirm and prompt never reach the native layer at all: a shim put into the page (every frame of the page's own process) answers them in the page itself (dismiss: undefined /
// false / null; accept: true / the default text) and keeps what they said. It is armed only while a call runs and for the linger after it (`until`, a clock time: it expires by itself), and a page
// that asks later gets its own native dialog as always. "Leave this page?" (beforeunload) cannot be answered in the page: it still goes through the debugger, and is never accepted.
//
// The shim's state lives in a property of the page's `window`, under a random per-guard name. That name is NOT secret from the page (Object.getOwnPropertyNames(window) lists it, even though it is
// not enumerable): a page can see it, read it and forge entries in its log. Nothing depends on the page not knowing it: everything read back is validated (cleanRead), every command to the page is
// time-limited (STEP_MS), and the property is deleted again when the guard disarms the page.
//
// Known gaps (docs/SECURITY.md): frames of another SITE (their own process) and pop-up tabs get no shim, so a dialog there still goes through the debugger path (or, for a pop-up, shows natively);
// a document that navigated away during a call took its answered dialogs with it (answered, not reported); a page can see the shim's wrappers (their toString and length differ from the native ones).
const crypto = require('node:crypto');

const MAX_DIALOGS = 10; // dialogs listed in one answer; a page running `for (;;) alert(x)` is answered the same way but the answer stays short
const ACTIVE_MS = 75_000; // how long the page-side shim stays armed while a call runs (a call is cut off at 60 s): it expires by itself if nobody disarms it
const SPIN_LIMIT = 100; // dialogs the shim answers between two reads: past it the page's own alert THROWS, which ends a `for (;;) alert(x)` loop instead of spinning it
const MAX_FRAMES = 20; // frames of the page the guard looks into (a page with more has the rest armed only until their clock expires: they are neither read nor disarmed)
const STEP_MS = 3000; // every command to a busy page is given this long: a page whose main thread is stuck must never hold the guard (or the release of the debugger) hostage
const MAX_READ = 20_000; // characters of what a page hands back: more than that is ignored
const KINDS = new Set(['alert', 'confirm', 'prompt']);
const LINE_BREAKS = new RegExp(`\\r\\n|\\r|\\n|${String.fromCharCode(0x2028)}|${String.fromCharCode(0x2029)}`, 'g');
const oneLine = (text) => String(text ?? '').replace(LINE_BREAKS, '\\n').slice(0, 500);

const guards = new WeakMap(); // webContents -> the one debugger session that answers its dialogs, shared by every call on that page
const dialogEvents = { alert: 0, beforeunload: 0, confirm: 0, other: 0, prompt: 0 }; // how many Page.javascriptDialogOpening events the debugger saw (the shim should leave none for alert, confirm and prompt)

/** What each kind of dialog event was counted so far (the tests read this: with the shim working, alert, confirm and prompt stay at 0). */
function dialogEventCounts() {
	return { ...dialogEvents };
}

/**
 * The shim, for a page-side property called `key` (random for every guard: a page cannot know it before the guard is installed). It wraps alert, confirm and prompt, answers them while
 * armed and keeps what they said in a short log; `restore()` puts the page's own functions back (at disarm, and at the first dialog after it expired by its clock). It sets `until` and
 * `accept` last, so the same text serves to install it and to re-arm it.
 */
function shimSource(key, until, accept) {
	return `(function () {
	var K = ${JSON.stringify(key)};
	var st = window[K];
	if (!st) {
		st = { until: 0, accept: false, log: [], more: 0, count: 0, w: null, real: null, now: Date.now };
		Object.defineProperty(window, K, { value: st, enumerable: false, configurable: true });
	}
	var on = function () { return st.now.call(Date) < st.until; };
	var note = function (type, text) {
		if (st.count >= ${SPIN_LIMIT}) throw new Error('too many dialogs');
		st.count += 1;
		if (st.log.length < ${MAX_DIALOGS}) st.log.push({ type: type, message: String(text === undefined ? '' : text).slice(0, 500) }); else st.more += 1;
	};
	st.install = function () {
		if (st.w) return;
		var real = { alert: window.alert, confirm: window.confirm, prompt: window.prompt };
		var gone = function (name, args) { var r = real[name]; st.restore(); return r.apply(window, args); }; // expired by its clock: the page's own dialog, and the page's own functions back
		st.real = real;
		st.w = {
			alert: function alert(text) { if (!on()) return gone('alert', arguments); note('alert', text); },
			confirm: function confirm(text) { if (!on()) return gone('confirm', arguments); note('confirm', text); return st.accept; },
			prompt: function prompt(text, dflt) { if (!on()) return gone('prompt', arguments); note('prompt', text); return st.accept ? (dflt === undefined ? '' : String(dflt)) : null; }
		};
		window.alert = st.w.alert;
		window.confirm = st.w.confirm;
		window.prompt = st.w.prompt;
	};
	st.restore = function () {
		if (!st.w) return;
		if (window.alert === st.w.alert) window.alert = st.real.alert;
		if (window.confirm === st.w.confirm) window.confirm = st.real.confirm;
		if (window.prompt === st.w.prompt) window.prompt = st.real.prompt;
		st.w = null;
	};
	st.install();
	st.until = ${Number(until) || 0};
	st.accept = ${accept === true};
	st.count = 0;
})()`;
}

const drainSource = (key) => `(function () { var s = window[${JSON.stringify(key)}]; if (!s) return ''; var out = JSON.stringify({ log: s.log.splice(0, ${MAX_DIALOGS}), more: s.more }); s.log.length = 0; s.more = 0; s.count = 0; return out; })()`;
const disarmSource = (key) => `(function () { var K = ${JSON.stringify(key)}; var s = window[K]; if (s) { s.until = 0; if (s.restore) s.restore(); if (window[K] === s) delete window[K]; } })()`;

/** What a page handed back, made safe: only the three kinds, at most MAX_DIALOGS lines of one line each, a clamped count. The page's own words are never trusted to be well formed. */
function cleanRead(value) {
	const out = { log: [], more: 0 };

	if (typeof value !== 'string' || value === '' || value.length > MAX_READ) return out;
	let parsed;

	try { parsed = JSON.parse(value); } catch { return out; }
	if (!parsed || typeof parsed !== 'object') return out;
	if (Array.isArray(parsed.log)) {
		for (const d of parsed.log.slice(0, MAX_DIALOGS)) {
			if (d && typeof d === 'object' && KINDS.has(d.type)) out.log.push({ message: typeof d.message === 'string' ? oneLine(d.message) : '', type: d.type }); // (a message that is not text is not looked at: String() of a hostile object can throw)
		}
	}
	const more = Number(parsed.more);

	out.more = Number.isFinite(more) ? Math.max(0, Math.min(1_000_000, Math.floor(more))) : 0;

	return out;
}

/** Stops answering a page's dialogs NOW: the linger timers are cleared, the shim disarmed (after the arming that is still under way), the listener removed, the debugger let go. */
function endDialogGuard(wc) {
	const g = guards.get(wc);

	if (g) g.end();
}

/**
 * Answers a page's dialogs while an agent action runs. They are dismissed unless the call said "accept"; "leave this page?" is never accepted. `collect()` (await it before `stop()`) brings in
 * what the page's shim kept; `stop()` returns what was seen during the call: [{ type, message }] (the page's own words, untrusted; at most MAX_DIALOGS, then one line saying how many more).
 * `failed` is set when the dialogs could not be watched (the debugger would not attach), so the answer can say so.
 *
 * A dialog can open a moment AFTER the call that caused it has answered (a slow page, a timer): with `linger` the shim stays armed and the listener on for that many ms after `stop()`,
 * still dismissing; what a late dialog said is handed to `onLate` at the next call. It ENDS EARLY (endDialogGuard) when the person takes over, the tab closes or moves to another site, when the
 * person clicks or types in the page, and when another feature takes the debugger away (the next call attaches again). After the linger the page gets its own dialogs again: the person's own
 * dialogs are never touched. Calls that start together, or inside another's linger, share one session; everything done to the page (arm, disarm, read) goes through one queue, in order.
 */
async function answerDialogs(wc, answer, { linger = 0, onLate = null, stepMs = STEP_MS } = {}) {
	const me = { active: true, answer, more: 0, onLate, seen: [], timer: null };
	let g = guards.get(wc);

	if (!g) {
		g = { contexts: new Map(), dbg: wc.debugger, ended: false, ids: new Set(), sink: null, stepMs, unhealthy: false, key: `__m${crypto.randomBytes(9).toString('hex')}`, lost: false, ours: false, q: Promise.resolve(), users: new Set() };
		const state = g;
		const person = (_event, input) => { // the person clicked or typed in the page: while only a linger is left, the page is theirs
			if (![...state.users].some((u) => u.active) && (input?.type === 'mouseDown' || input?.type === 'keyDown')) state.end();
		};
		// every command to the page is given `stepMs`: a page whose main thread is busy never answers, and must not hold the queue (or the release of the debugger) for as long as it stays busy.
		// A command that timed out marks the guard unhealthy: the rest of that round is skipped (a new call tries again), but ending still lets the debugger go.
		const send = (method, params) => new Promise((resolve, reject) => {
			const timer = setTimeout(() => { state.unhealthy = true; reject(new Error(`${method} did not answer in ${state.stepMs} ms`)); }, state.stepMs);

			state.dbg.sendCommand(method, params).then((value) => { clearTimeout(timer); resolve(value); }, (error) => { clearTimeout(timer); reject(error); });
		});

		state.onMessage = (_event, method, params) => {
			if (method === 'Runtime.executionContextCreated') {
				const c = params?.context;

				if (c?.auxData?.isDefault === true && state.contexts.size < MAX_FRAMES) state.contexts.set(c.id, c.auxData.frameId);

				return;
			}
			if (method === 'Runtime.executionContextDestroyed') return void state.contexts.delete(params?.executionContextId);
			if (method === 'Runtime.executionContextsCleared') return void state.contexts.clear();
			if (method !== 'Page.javascriptDialogOpening') return;
			dialogEvents[KINDS.has(params.type) || params.type === 'beforeunload' ? params.type : 'other'] += 1;
			const users = [...state.users];
			const who = users.reverse().find((u) => u.active) ?? users[0]; // the call that is running now, else one that is lingering
			const seen = { type: String(params.type), message: oneLine(params.message) };

			if (who?.active) {
				if (who.seen.length < MAX_DIALOGS) who.seen.push(seen);
				else who.more += 1;
			} else who?.onLate?.(seen);
			// "Leave this page?" is never accepted: the person's unsaved work would be thrown away without them. It stays, and the call says so.
			state.dbg.sendCommand('Page.handleJavaScriptDialog', { accept: who?.answer === 'accept' && who.active && params.type !== 'beforeunload' }).catch(() => {});
		};
		// everything done to the page goes one after the other through here: two arms can never interleave their removes and adds across awaits
		state.run = (work) => {
			const p = state.q.then(work);

			state.q = p.catch(() => {});

			return p;
		};
		// `expression` in every frame of the page's own process that the guard knows (the top frame when it knows none): the results that came back
		const inFrames = async (expression) => {
			const ids = [...state.contexts.keys()];
			const results = [];

			for (const contextId of ids.length ? ids : [undefined]) {
				if (state.unhealthy) break; // the page did not answer: no more frames this round
				try {
					results.push((await send('Runtime.evaluate', { expression, returnByValue: true, ...(contextId === undefined ? {} : { contextId }) }))?.result?.value);
				} catch { /* that frame is gone */ }
			}

			return results;
		};
		// what the page's shim kept since the last time, from every frame: { log: [{ type, message }], more }
		const readAll = async () => {
			const out = { log: [], more: 0 };

			for (const value of await inFrames(drainSource(state.key))) {
				const one = cleanRead(value);

				for (const d of one.log) {
					if (out.log.length < MAX_DIALOGS) out.log.push(d);
					else out.more += 1;
				}
				out.more += one.more;
			}

			return out;
		};
		// puts the shim into the page now and into every page it goes to, armed until `until` (a clock time; 0 disarms in every frame), answering `accept`.
		// The new script is added BEFORE the old one is removed, so a navigation never lands in a gap with neither.
		state.arm = (until, accept) => state.run(async () => {
			if (state.ended && until > 0) return; // ended (Take over, close...) while this was waiting its turn: never armed again
			if (state.unhealthy) return; // the page is not answering: nothing more is asked of it this round
			const old = [...state.ids];

			try {
				if (until > 0) {
					const id = (await send('Page.addScriptToEvaluateOnNewDocument', { runImmediately: true, source: shimSource(state.key, until, accept) }))?.identifier;

					if (id) state.ids.add(id);
				} else {
					const kept = await readAll(); // dialogs that opened since the last call are told at the next one: nothing is lost with the property that is about to go

					for (const d of kept.log) state.sink?.(d);
					if (kept.more) state.sink?.({ message: `${kept.more} more dialogs opened later and were answered the same way`, type: 'more' });
					await inFrames(disarmSource(state.key));
				}
			} catch { /* the debugger path still answers what the shim cannot */ }
			for (const id of old) {
				if (state.unhealthy) break;
				try { await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: id }); } catch { /* already removed */ }
				state.ids.delete(id);
			}
		});
		state.drain = () => state.run(readAll).catch(() => ({ log: [], more: 0 }));
		state.onDetach = () => { state.lost = true; state.end(); }; // the debugger is already gone: nothing to disarm through, nothing to detach
		state.end = () => {
			if (state.ended) return;
			state.ended = true;
			for (const u of state.users) clearTimeout(u.timer);
			state.users.clear();
			state.dbg.removeListener('message', state.onMessage);
			state.dbg.removeListener('detach', state.onDetach);
			if (typeof wc.removeListener === 'function') { wc.removeListener('before-mouse-event', person); wc.removeListener('before-input-event', person); }
			if (guards.get(wc) === state) guards.delete(wc);
			// disarm the page's shim once whatever arming is still under way has finished (it needs the debugger), then let the debugger go; the shim also expires by its own clock
			const finish = () => {
				const newer = guards.get(wc); // a call that came in meanwhile made a new guard that found the debugger attached: it takes over holding it

				if (newer) newer.ours = newer.ours || state.ours;
				else if (state.ours && !state.lost) try { state.dbg.detach(); } catch { /* already gone */ }
			};

			state.arm(0, false).then(finish, finish);
		};
		guards.set(wc, state); // registered BEFORE the debugger is attached: a second call at the same moment finds it and waits for the same `ready`
		state.ready = (async () => {
			for (let attempt = 0; attempt < 2; attempt++) { // one more try: the debugger can be busy for a moment
				try {
					if (!state.dbg.isAttached()) {
						state.dbg.attach('1.3');
						state.ours = true;
					}
					state.dbg.on('message', state.onMessage); // before Runtime.enable: the page's frames are announced by that very call
					await send('Page.enable');
					await send('Runtime.enable');
					state.dbg.on('detach', state.onDetach); // another feature (Mark up, an upload, DevTools) took the debugger: this guard is dead, the next call makes a new one
					if (typeof wc.on === 'function') { wc.on('before-mouse-event', person); wc.on('before-input-event', person); }

					return true;
				} catch {
					state.dbg.removeListener('message', state.onMessage);
					if (state.ours) try { state.dbg.detach(); } catch { /* already gone */ }
					state.ours = false;
				}
			}

			return false;
		})();
	}
	const guard = g;

	guard.users.add(me);
	guard.unhealthy = false; // a new call tries the page again
	guard.sink = onLate ?? guard.sink;
	if (!(await guard.ready)) {
		guard.users.delete(me);
		guard.end();

		return { failed: true, stop: () => me.seen }; // DevTools has the page: nothing can be answered
	}
	guard.unhealthy = false; // (a command that timed out while it attached must not stop the first arming)
	if (guard.ended) return { failed: false, stop: () => me.seen, collect: async () => {} }; // ended while this call waited (the person took over): nothing to answer
	await guard.arm(Date.now() + ACTIVE_MS, answer === 'accept');
	const kept = await guard.drain(); // what the page's shim kept since an earlier call (a late dialog): told as late

	for (const d of kept.log) me.onLate?.(d);
	if (kept.more) me.onLate?.({ message: `${kept.more} more dialogs opened later and were answered the same way`, type: 'more' });
	const done = () => (me.more ? [...me.seen, { message: `${me.more} more dialogs opened and were answered the same way`, type: 'more' }] : me.seen);

	return {
		failed: false,
		peek: () => done(), // what was seen so far, without ending the call
		// what the shim kept DURING this call, in every frame (await this before stop())
		collect: async () => {
			if (guard.ended || !me.active) return;
			const now = await guard.drain();

			for (const d of now.log) {
				if (me.seen.length < MAX_DIALOGS) me.seen.push(d);
				else me.more += 1;
			}
			me.more += now.more;
		},
		stop: () => {
			if (!me.active) return done();
			me.active = false;
			const stillRunning = [...guard.users].filter((u) => u !== me && u.active);

			if (!guard.ended) {
				// the page answers as the NEWEST call still running asked (a call that said accept must not leave the page on "accept" for one that did not), else for the linger it dismisses
				if (stillRunning.length) void guard.arm(Date.now() + ACTIVE_MS, stillRunning.at(-1).answer === 'accept');
				else if (linger > 0) void guard.arm(Date.now() + linger, false);
			}
			if (linger > 0 && !guard.ended) {
				me.timer = setTimeout(() => { guard.users.delete(me); if (guard.users.size === 0) guard.end(); }, linger);
				if (typeof me.timer.unref === 'function') me.timer.unref();
			} else {
				guard.users.delete(me);
				if (guard.users.size === 0) guard.end();
			}

			return done();
		}
	};
}

/**
 * Runs one agent action under the dialog guard: `open(answer)` starts it (answerDialogs, with the tab's linger and late buffer), `earlier()` hands back the dialogs that opened
 * after an earlier call had answered, and `work()` is the action. The reply gets what the page opened meanwhile as `dialogs` (and `dialogsNotWatched` when the guard could not attach).
 * The guard is stopped (its linger starts) even when the action throws.
 */
async function guarded(wc, { answer, earlier, open }, work) {
	const answering = await open(answer);
	const before = earlier();
	let reply;
	let seen = [];

	try {
		reply = await work();
		await answering.collect?.();
	} finally {
		seen = answering.stop();
	}
	const all = [...before, ...seen];

	return all.length || answering.failed ? { ...reply, ...(answering.failed ? { dialogsNotWatched: true } : {}), ...(all.length ? { dialogs: all } : {}) } : reply;
}

module.exports = { ACTIVE_MS, MAX_DIALOGS, SPIN_LIMIT, answerDialogs, cleanRead, dialogEventCounts, disarmSource, drainSource, endDialogGuard, guarded, oneLine, shimSource };
