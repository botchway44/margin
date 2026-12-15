'use strict';
// Key combinations for the model's browser_press (browser/control.js): which are sent as typed and which are refused.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { MAX_WAIT_MS, SPIN_LIMIT, answerDialogs, cleanRead, disarmSource, drainSource, shimSource, endDialogGuard, guarded, parseKey, privateCopy, sendKey, sweepCopies, waitMs } = require('../browser/control');

test('a plain key keeps working as before', () => {
	assert.deepEqual(parseKey('Enter'), { code: 'Enter', modifiers: [], text: '\r' });
	assert.deepEqual(parseKey('escape'), { code: 'Esc', modifiers: [], text: '' });
	assert.deepEqual(parseKey('ArrowDown'), { code: 'Down', modifiers: [], text: '' });
	assert.deepEqual(parseKey('a'), { code: 'a', modifiers: [], text: 'a' });
	assert.deepEqual(parseKey('F5'), { code: 'F5', modifiers: [], text: '' });
	assert.deepEqual(parseKey('Space'), { code: 'Space', modifiers: [], text: ' ' });
	assert.deepEqual(parseKey('+'), { code: '+', modifiers: [], text: '+' });
});

test('a combination names its modifiers and types no text', () => {
	assert.deepEqual(parseKey('Control+A'), { code: 'A', modifiers: ['control'], text: '' });
	assert.deepEqual(parseKey('Meta+Shift+Z'), { code: 'Z', modifiers: ['meta', 'shift'], text: '' });
	assert.deepEqual(parseKey('cmd+ArrowLeft'), { code: 'Left', modifiers: ['meta'], text: '' });
	assert.deepEqual(parseKey('Shift+a'), { code: 'a', modifiers: ['shift'], text: 'A' });
	assert.deepEqual(parseKey('Alt+ArrowLeft'), { code: 'Left', modifiers: ['alt'], text: '' });
});

test('the shared table (also read by the headless browser\'s test): what is allowed passes and everything else is refused', () => {
	const table = JSON.parse(fs.readFileSync(path.join(__dirname, 'key-combos.json'), 'utf8'));

	for (const combo of table.allowed) assert.doesNotThrow(() => parseKey(combo), combo);
	for (const combo of table.refused) assert.throws(() => parseKey(combo), /refused|unknown key/, combo);
});

test('copy, cut, paste, quit and close are refused with a reason, and a command of the app (Take over is Cmd+Shift+T) is too', () => {
	for (const combo of ['Control+C', 'Meta+c', 'cmd+V', 'Ctrl+x']) assert.throws(() => parseKey(combo), /clipboard/, combo);
	for (const combo of ['Meta+Shift+C', 'Control+Alt+V', 'Meta+Q', 'Control+w', 'command+W', 'Meta+Shift+T']) assert.throws(() => parseKey(combo), /refused/, combo);
	assert.throws(() => parseKey('Meta+Shift+T'), /Allowed: /);
});

test('a plain c, v, x, q or w (no Control or Meta) is just a letter', () => {
	for (const letter of ['c', 'v', 'x', 'q', 'w', 'Shift+C']) assert.doesNotThrow(() => parseKey(letter), letter);
});

test('nonsense is refused with a sentence', () => {
	assert.throws(() => parseKey(''), /no key/);
	assert.throws(() => parseKey('Hyper+A'), /unknown key "Hyper"/);
	assert.throws(() => parseKey('Control+Banana'), /unknown key "Banana"/);
});

test('a combination is sent with its modifiers on every event, and types no text', () => {
	const sent = [];

	sendKey({ sendInputEvent: (e) => sent.push(e) }, parseKey('Control+A'));
	assert.deepEqual(sent, [{ type: 'keyDown', keyCode: 'A', modifiers: ['control'] }, { type: 'keyUp', keyCode: 'A', modifiers: ['control'] }]);
	sent.length = 0;
	sendKey({ sendInputEvent: (e) => sent.push(e) }, parseKey('Enter'));
	assert.deepEqual(sent.map((e) => e.type), ['keyDown', 'char', 'keyUp']);
	assert.ok(sent.every((e) => !('modifiers' in e)));
});

test('how long a wait may be: at least 100 ms, at most 15 s, 5 s when not said', () => {
	assert.equal(MAX_WAIT_MS, 15000);
	assert.equal(waitMs(undefined), 5000);
	assert.equal(waitMs('x'), 5000);
	assert.equal(waitMs(1), 100);
	assert.equal(waitMs(999999), 15000);
	assert.equal(waitMs(2500.4), 2500);
});

/** A debugger that can be told to fail, can be taken away by "someone else", and says what was sent to it. */
function fakeDebugger({ failEnable = 0 } = {}) {
	const handlers = { detach: [], message: [] };
	const sent = [];
	let failures = failEnable;
	const dbg = {
		attaches: 0,
		kept: [], // what the page's shim has kept in the top frame (the fake page puts entries here)
		keptIn: {}, // ...and in other frames, by execution context id
		ids: 0,
		badRemoves: 0, // a script removed twice, or one that was never added
		live: new Set(), // the scripts that are added and not removed
		slow: 0,
		hang: new Set(), // commands that never answer
		attached: false,
		isAttached: () => dbg.attached,
		attach: () => { dbg.attached = true; dbg.attaches += 1; },
		detach: () => { if (dbg.attached) { dbg.attached = false; handlers.detach.slice().forEach((fn) => fn()); } },
		on: (name, fn) => handlers[name].push(fn),
		removeListener: (name, fn) => { const at = handlers[name].indexOf(fn); if (at >= 0) handlers[name].splice(at, 1); },
		sendCommand: async (method, params) => {
			sent.push([method, params]);
			if (method === 'Page.enable' && failures > 0) { failures -= 1; throw new Error('busy'); }
			if (dbg.slow) await new Promise((r) => setTimeout(r, dbg.slow)); // a debugger that answers slowly: the calls to it overlap
			if (dbg.hang.has(method)) return new Promise(() => {}); // a page whose main thread is busy: it never answers
			if (method === 'Page.addScriptToEvaluateOnNewDocument') { const id = `script-${++dbg.ids}`; dbg.live.add(id); return { identifier: id }; }
			if (method === 'Page.removeScriptToEvaluateOnNewDocument') { if (!dbg.live.delete(params.identifier)) { dbg.badRemoves += 1; throw new Error('No script with given id'); } return {}; }
			if (method === 'Runtime.evaluate' && /splice\(0, 10\)/.test(params.expression)) {
				const mine = params.contextId === undefined ? dbg.kept : (dbg.keptIn[params.contextId] ??= []);

				return { result: { value: mine.length ? JSON.stringify({ log: mine.splice(0), more: 0 }) : '' } };
			}
		}
	};

	return {
		dbg,
		handlers,
		sent,
		answers: () => sent.filter(([m]) => m === 'Page.handleJavaScriptDialog').map(([, p]) => p),
		open: (type, message) => handlers.message.slice().forEach((fn) => fn(null, 'Page.javascriptDialogOpening', { message, type })),
		frame: (id, frameId = `f${id}`) => handlers.message.slice().forEach((fn) => fn(null, 'Runtime.executionContextCreated', { context: { auxData: { frameId, isDefault: true }, id } })),
		takenAway: () => { dbg.attached = false; handlers.detach.slice().forEach((fn) => fn()); } // another feature (Mark up, an upload, DevTools) took it
	};
}

const tick = () => new Promise((r) => setTimeout(r, 5)); // the guard disarms the page and then lets the debugger go: a moment, not at once

/** A page that tells its listeners about the person's clicks and keys. */
function fakePage(f) {
	const on = { 'before-input-event': [], 'before-mouse-event': [] };

	return { debugger: f.dbg, on: (n, fn) => on[n].push(fn), removeListener: (n, fn) => on[n].splice(on[n].indexOf(fn), 1), person: (name, type) => on[name].slice().forEach((fn) => fn(null, { type })), listening: () => on['before-input-event'].length + on['before-mouse-event'].length };
}

test('a dialog is dismissed by default, accepted when asked, and "leave this page?" is NEVER accepted', async () => {
	for (const [answer, type, accept] of [['dismiss', 'confirm', false], ['accept', 'confirm', true], ['accept', 'alert', true], ['accept', 'beforeunload', false], ['dismiss', 'beforeunload', false]]) {
		const f = fakeDebugger();
		const session = await answerDialogs({ debugger: f.dbg }, answer);

		f.open(type, 'Sure?');
		const seen = session.stop();

		assert.deepEqual(seen, [{ message: 'Sure?', type }]);
		assert.deepEqual(f.answers(), [{ accept }], `${answer} ${type}`);
		await tick();
		assert.equal(f.dbg.attached, false, 'the debugger is let go after the call');
	}
});

test('the debugger is let go when it cannot be used (after one more try), and a debugger someone else holds is left alone', async () => {
	const failing = fakeDebugger({ failEnable: 2 });
	const session = await answerDialogs({ debugger: failing.dbg }, 'dismiss');

	assert.equal(session.failed, true, 'the call can say the dialogs could not be watched');
	assert.deepEqual(session.stop(), []);
	await tick();
	assert.equal(failing.dbg.attached, false, 'attached by us, Page.enable failed twice: detached again');
	const once = fakeDebugger({ failEnable: 1 });

	assert.equal((await answerDialogs({ debugger: once.dbg }, 'dismiss')).failed, false, 'the second try worked');
	const held = fakeDebugger();

	held.dbg.attached = true;
	(await answerDialogs({ debugger: held.dbg }, 'dismiss')).stop();
	assert.equal(held.dbg.attached, true, 'not ours: not detached');
});

test('the dialogs of one answer are capped at ten, with a line saying how many more, and newlines in their text are escaped', async () => {
	const f = fakeDebugger();
	const session = await answerDialogs({ debugger: f.dbg }, 'dismiss');

	for (let i = 0; i < 25; i++) f.open('alert', i === 0 ? 'line one\nline two\r\nline three' : `x${i}`);
	const seen = session.stop();

	assert.equal(seen.length, 11);
	assert.equal(seen[0].message, 'line one\\nline two\\nline three');
	assert.deepEqual(seen[10], { message: '15 more dialogs opened and were answered the same way', type: 'more' });
	assert.equal(f.answers().length, 25, 'every one of them was still answered');
});

// ---- the private copy a page is given (never the original) ----

const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'control-copy-test-'));
const infoOf = (file) => { const s = fs.statSync(file); return { ino: s.ino, path: file, size: s.size }; };

test('the page gets a private read-only copy with the same name and bytes, in a folder of its own', () => {
	const dir = scratch();
	const file = path.join(dir, 'report.txt');
	const root = path.join(dir, 'copies');

	fs.writeFileSync(file, 'hello upload');
	const copy = privateCopy(infoOf(file), root);

	assert.notEqual(copy, file);
	assert.equal(path.basename(copy), 'report.txt');
	assert.equal(fs.readFileSync(copy, 'utf8'), 'hello upload');
	assert.equal(fs.statSync(copy).mode & 0o777, 0o400);
	fs.writeFileSync(file, 'changed after');
	assert.equal(fs.readFileSync(copy, 'utf8'), 'hello upload', 'a later change to the original does not reach the page');
	fs.rmSync(dir, { force: true, recursive: true });
});

test('a link, a file that is another one now, one that grew, one with a second name and a missing one are refused, and nothing is copied', () => {
	const dir = scratch();
	const file = path.join(dir, 'a.txt');
	const root = path.join(dir, 'copies');
	const link = path.join(dir, 'link.txt');
	const other = path.join(dir, 'other.txt');

	fs.writeFileSync(file, 'data');
	fs.writeFileSync(other, 'data');
	fs.symlinkSync(file, link);
	const good = infoOf(file);

	assert.throws(() => privateCopy({ ...good, path: link }, root), /changed since it was checked/);
	assert.throws(() => privateCopy({ ...good, path: other }, root), /changed since it was checked/); // another inode
	assert.throws(() => privateCopy({ ...good, size: good.size + 1 }, root), /changed since it was checked/);
	assert.throws(() => privateCopy({ ...good, path: path.join(dir, 'gone.txt') }, root), /changed since it was checked/);
	fs.linkSync(file, path.join(dir, 'second-name.txt'));
	assert.throws(() => privateCopy(good, root), /changed since it was checked/);
	assert.equal(fs.existsSync(root) ? fs.readdirSync(root).length : 0, 0);
	fs.rmSync(dir, { force: true, recursive: true });
});

test('copies older than ten minutes are swept, newer ones stay', () => {
	const dir = scratch();
	const old = path.join(dir, 'u-old');
	const fresh = path.join(dir, 'u-new');

	fs.mkdirSync(old);
	fs.mkdirSync(fresh);
	sweepCopies(dir, Date.now() + 11 * 60_000); // "now" is eleven minutes on: both are old
	assert.equal(fs.readdirSync(dir).length, 0);
	fs.mkdirSync(fresh);
	sweepCopies(dir);
	assert.equal(fs.readdirSync(dir).length, 1, 'a copy made just now stays');
	fs.rmSync(dir, { force: true, recursive: true });
});


test('a dialog that opens AFTER the call has answered is still dismissed, handed to onLate, and the debugger is let go once the linger is over', async () => {
	const f = fakeDebugger();
	const late = [];
	const session = await answerDialogs({ debugger: f.dbg }, 'dismiss', { linger: 40, onLate: (d) => late.push(d) });

	f.open('alert', 'during');
	assert.deepEqual(session.stop(), [{ message: 'during', type: 'alert' }]);
	assert.equal(f.dbg.attached, true, 'still listening just after the call');
	f.open('alert', 'afterwards');
	assert.deepEqual(late, [{ message: 'afterwards', type: 'alert' }]);
	assert.deepEqual(f.answers(), [{ accept: false }, { accept: false }]);
	await new Promise((r) => setTimeout(r, 90));
	await tick();
	assert.equal(f.dbg.attached, false, 'let go after the linger');
	assert.equal(f.handlers.message.length, 0);
});

test('a call that starts inside another call\'s linger keeps the one debugger session alive, and takes its own dialogs', async () => {
	const f = fakeDebugger();
	const wc = { debugger: f.dbg };
	const first = await answerDialogs(wc, 'dismiss', { linger: 40 });

	first.stop();
	const second = await answerDialogs(wc, 'accept');

	await new Promise((r) => setTimeout(r, 90)); // the first one's linger is over, the second is still running
	assert.equal(f.dbg.attached, true);
	f.open('confirm', 'now');
	assert.deepEqual(second.stop(), [{ message: 'now', type: 'confirm' }]);
	assert.equal(f.answers().at(-1).accept, true);
	await tick();
	assert.equal(f.dbg.attached, false);
});

test('two calls that start at the same moment share ONE guard: one attach, one Page.enable, and each hears its own dialogs', async () => {
	const f = fakeDebugger();
	const wc = { debugger: f.dbg };
	const [one, two] = await Promise.all([answerDialogs(wc, 'dismiss'), answerDialogs(wc, 'accept')]);

	assert.equal(f.dbg.attaches, 1);
	assert.equal(f.sent.filter(([m]) => m === 'Page.enable').length, 1);
	f.open('confirm', 'for the later one'); // the call that started last is the one that is running
	assert.deepEqual(two.stop(), [{ message: 'for the later one', type: 'confirm' }]);
	one.stop();
	await tick();
	assert.equal(f.dbg.attached, false);
});

test('when another feature takes the debugger away during the linger, the guard is dropped and the NEXT call attaches again', async () => {
	const f = fakeDebugger();
	const wc = { debugger: f.dbg };
	const first = await answerDialogs(wc, 'dismiss', { linger: 5000, onLate: () => {} });

	first.stop();
	assert.equal(f.dbg.attaches, 1);
	f.takenAway(); // Mark up capture, an upload, or the person opening DevTools
	assert.equal(f.handlers.message.length, 0, 'the dead guard listens to nothing');
	const next = await answerDialogs(wc, 'dismiss');

	assert.equal(f.dbg.attaches, 2, 're-attached');
	f.open('alert', 'again');
	assert.deepEqual(next.stop(), [{ message: 'again', type: 'alert' }]);
});

test('the linger ENDS at once when the person takes over, the tab closes or moves, or the browser is disposed; and a dialog after that is not answered or told', async () => {
	for (const why of ['take over', 'close', 'other site', 'dispose']) {
		const f = fakeDebugger();
		const wc = { debugger: f.dbg };
		const late = [];
		const session = await answerDialogs(wc, 'dismiss', { linger: 60_000, onLate: (d) => late.push(d) });

		session.stop();
		assert.equal(f.dbg.attached, true, `${why}: lingering`);
		endDialogGuard(wc); // the controller calls this for every one of those four events
		await tick();
		assert.equal(f.dbg.attached, false, `${why}: let go at once`);
		assert.equal(f.handlers.message.length, 0);
		f.open('confirm', "the person's own"); // the person's dialog: nobody listens
		assert.deepEqual(late, []);
		assert.deepEqual(f.answers(), [], `${why}: the person's dialog was not answered`);
		endDialogGuard(wc); // twice is harmless
	}
});

test('a call that is running when the person takes over stops cleanly; the next call after they hand it back makes a new guard', async () => {
	const f = fakeDebugger();
	const wc = { debugger: f.dbg };
	const running = await answerDialogs(wc, 'dismiss', { linger: 60_000 });

	endDialogGuard(wc);
	f.open('alert', 'the person');
	assert.deepEqual(running.stop(), []);
	assert.deepEqual(f.answers(), []);
	const again = await answerDialogs(wc, 'dismiss');

	assert.equal(f.handlers.message.length, 1, 'a new guard is listening');
	f.open('alert', 'after they handed it back');
	assert.deepEqual(again.stop(), [{ message: 'after they handed it back', type: 'alert' }]);
	await tick();
	assert.equal(f.dbg.attached, false, 'and let go at the end (ownership moved to the new guard)');
});

test('while only a linger is left, a click or a key of the PERSON ends it (the page is theirs); a call that is running is not ended by input', async () => {
	const f = fakeDebugger();
	const page = fakePage(f);
	const late = [];
	const running = await answerDialogs(page, 'dismiss', { linger: 60_000, onLate: (d) => late.push(d) });

	page.person('before-mouse-event', 'mouseDown'); // the call's own click arrives like this too
	assert.equal(f.dbg.attached, true, 'a running call is never ended by input');
	running.stop();
	page.person('before-mouse-event', 'mouseMove');
	assert.equal(f.dbg.attached, true, 'a pointer move is not a click');
	page.person('before-input-event', 'keyDown');
	await tick();
	assert.equal(f.dbg.attached, false, 'the person typed: the guard ends');
	assert.equal(page.listening(), 0, 'and takes its input listeners off');
	f.open('confirm', "the person's own");
	assert.deepEqual(late, []);
});

test('the controller really ends the dialog guard on Take over, tab close, a move to another site and dispose (a removed call is caught here)', () => {
	const src = fs.readFileSync(path.join(__dirname, '../browser/controller.js'), 'utf8');

	assert.match(src, /paused = value === true;\n\t+if \(paused\) for \(const t of tabs\.values\(\)\)[^\n]*endDialogGuard\(/);
	assert.match(fs.readFileSync(path.join(__dirname, '../browser/chat-views.js'), 'utf8'), /ctx\.endDialogGuard\(t\.view\.webContents\);\n\t+if \(!t\.view\.webContents\.isDestroyed\(\)\) t\.view\.webContents\.close\(\)/); // dropView (chat-views.js), which closeTab and the page limit both use
	assert.match(src, /site !== lastSite\) endDialogGuard\(wc\)/);
	assert.match(src, /function dispose\(\) \{[\s\S]*?endDialogGuard\([\s\S]*?\n\t\}/);
	assert.match(src, /lingerEnv !== undefined && lingerEnv !== ''/); // 0 is a real value for the linger
});

// ---- the dialog guard covers EVERY agent action (C-389 follow-up) ----

const controllerSource = () => fs.readFileSync(path.join(__dirname, '../browser/controller.js'), 'utf8');
const listOf = (name) => [...controllerSource().match(new RegExp(`const ${name} = new Set\\(\\[([^\\]]*)\\]\\)`))[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);

test('every tab action is under the dialog guard except close (which ends it): none can be left out by a list that was not kept up', () => {
	const actions = listOf('TAB_ACTIONS');

	assert.deepEqual(listOf('UNGUARDED_ACTIONS'), ['close']);
	for (const action of ['hover', 'scroll', 'select', 'upload', 'find', 'wait', 'eval', 'press', 'type', 'click', 'back', 'forward', 'reload', 'goto', 'show', 'snapshot', 'screenshot']) assert.ok(actions.includes(action), action);
	const src = controllerSource();

	assert.match(src, /if \(UNGUARDED_ACTIONS\.has\(action\)\) \{/);
	assert.match(src, /return await withDialogGuard\(wc, \{[^\n]*\}, \(\) => tabStep\(action, wc, args, step\)\)/); // everything else goes through the one wrapper
	assert.match(src, /async function goto\([\s\S]*?dialogsFor\(wc, id, 'dismiss'\)/); // go has its own answer (it must not accept "leave this page?")
	assert.equal(/DIALOG_ACTIONS/.test(src), false, 'the old list of actions that were guarded is gone');
});

for (const action of ['hover', 'scroll', 'select', 'upload', 'find', 'wait', 'eval', 'press', 'type', 'click', 'back', 'forward', 'reload', 'show', 'snapshot', 'screenshot']) {
	test(`${action}: a page alert that opens during the action is answered by the guard, the action does not hang, and the model is told`, async () => {
		const f = fakeDebugger();
		const wc = { debugger: f.dbg };
		const late = [];
		const reply = await guarded(wc, { answer: 'dismiss', earlier: () => [], open: (answer) => answerDialogs(wc, answer, { linger: 0, onLate: (d) => late.push(d) }) }, async () => {
			f.open('alert', `${action} made the page alert`); // the page's script blocks until the dialog is answered: the fake answers it through the debugger like the real one

			return { ok: true };
		});

		assert.deepEqual(reply, { dialogs: [{ message: `${action} made the page alert`, type: 'alert' }], ok: true });
		assert.deepEqual(f.answers(), [{ accept: false }]);
		await tick();
		assert.equal(f.dbg.attached, false);
	});
}

test('guarded: dialogs that opened after an earlier call are told first, a guard that cannot attach says so, and the guard is stopped when the action throws', async () => {
	const f = fakeDebugger();
	const wc = { debugger: f.dbg };
	const first = await guarded(wc, { answer: 'dismiss', earlier: () => [{ late: true, message: 'before', type: 'alert' }], open: (a) => answerDialogs(wc, a) }, async () => ({ ok: true }));

	assert.deepEqual(first.dialogs, [{ late: true, message: 'before', type: 'alert' }]);
	const broken = fakeDebugger({ failEnable: 2 });
	const wc2 = { debugger: broken.dbg };
	const unwatched = await guarded(wc2, { answer: 'dismiss', earlier: () => [], open: (a) => answerDialogs(wc2, a) }, async () => ({ ok: true }));

	assert.deepEqual(unwatched, { dialogsNotWatched: true, ok: true });
	await assert.rejects(guarded(wc, { answer: 'dismiss', earlier: () => [], open: (a) => answerDialogs(wc, a) }, async () => { throw new Error('boom'); }), /boom/);
	await tick();
	assert.equal(f.dbg.attached, false, 'stopped even though the action threw');
});

// ---- the page-side shim: alert, confirm and prompt never reach Electron's native sheet (which stays on screen after a debugger answer) ----

const KEY = '__mTESTKEY';

/** A page with a window whose real dialogs are spies, and the shim put into it the way the debugger does. `arm(until, accept)` is the same source the guard adds as a script. */
function pageWithShim() {
	const native = [];
	const window = { alert: (m) => { native.push(['alert', m]); }, confirm: (m) => { native.push(['confirm', m]); return true; }, prompt: (m) => { native.push(['prompt', m]); return 'person typed'; } };
	const context = vm.createContext({ window, Date, JSON, String, Object, Error });

	const state = () => window[KEY];

	return {
		native,
		state,
		window,
		arm: (until, accept) => vm.runInContext(shimSource(KEY, until, accept), context),
		stopClock: () => vm.runInContext('Date.now = function () { return 0; }', context), // a page that stops its clock AFTER the shim was put in
		disarm: () => vm.runInContext(disarmSource(KEY), context),
		drain: () => JSON.parse(vm.runInContext(drainSource(KEY), context) || '{"log":[],"more":0}')
	};
}

test('the shim, while armed, answers alert, confirm and prompt in the page (never natively) and keeps what they said', () => {
	const page = pageWithShim();

	page.arm(Date.now() + 60_000, false);
	assert.equal(page.window.alert('hello'), undefined);
	assert.equal(page.window.confirm('sure?'), false);
	assert.equal(page.window.prompt('name?', 'dflt'), null);
	assert.deepEqual(page.native, [], 'nothing reached the native dialogs');
	page.arm(Date.now() + 60_000, true);
	assert.equal(page.window.confirm('again?'), true);
	assert.equal(page.window.prompt('name?', 'dflt'), 'dflt');
	assert.equal(page.window.prompt('name?'), '');
	const kept = page.drain();

	assert.deepEqual(kept.log.map((d) => `${d.type}:${d.message}`), ['alert:hello', 'confirm:sure?', 'prompt:name?', 'confirm:again?', 'prompt:name?', 'prompt:name?']);
	assert.deepEqual(page.drain().log, [], 'drained once');
});

test('the shim caps what it keeps, and once it is disarmed or expired the page gets its own native dialogs (and its own functions) back', () => {
	const page = pageWithShim();
	const own = { alert: page.window.alert, confirm: page.window.confirm, prompt: page.window.prompt }; // before the shim: put in only when it is armed

	page.arm(Date.now() + 60_000, false);
	assert.notEqual(page.window.alert, own.alert, 'armed: wrapped');
	for (let i = 0; i < 25; i++) page.window.alert(`x${i}`);
	const kept = page.drain();

	assert.equal(kept.log.length, 10);
	assert.equal(kept.more, 15);
	page.arm(Date.now() - 1, false); // expired by its own clock
	page.window.alert('the person\'s page asks');
	assert.equal(page.window.alert, own.alert, 'the first dialog after it expired put the page\'s own functions back');
	assert.equal(page.window.confirm('delete?'), true);
	assert.deepEqual(page.native, [['alert', 'the person\'s page asks'], ['confirm', 'delete?']]);
	page.arm(Date.now() + 60_000, false);
	page.disarm();
	assert.equal(page.window.prompt, own.prompt, 'a disarm puts them back at once');
	assert.equal(page.window.prompt('x'), 'person typed');
});

test('a page that stops its clock cannot keep the shim armed: it reads the clock it captured', () => {
	const page = pageWithShim();

	page.arm(Date.now() + 60_000, false); // (the new-document script runs this before any script of the page)
	page.stopClock();
	page.window.alert('armed');
	page.arm(Date.now() - 1, false);
	page.window.alert('expired');
	assert.deepEqual(page.native, [['alert', 'expired']]);
});

test('a page that alerts in a loop is answered a bounded number of times, then its own alert THROWS (the loop ends instead of spinning)', () => {
	const page = pageWithShim();

	page.arm(Date.now() + 60_000, false);
	let calls = 0;

	assert.throws(() => { for (;;) { calls += 1; page.window.alert('again'); } }, /too many dialogs/);
	assert.equal(calls, SPIN_LIMIT + 1);
	assert.equal(page.drain().log.length, 10, 'what is kept stays short');
	page.window.alert('after a read the count starts again'); // (a read resets it)
	assert.equal(page.drain().log.length, 1);
});

test('the shim lives under a random key that is different for every guard, and cleanRead trusts nothing a page hands back', async () => {
	const keys = new Set();

	for (let i = 0; i < 3; i++) {
		const f = fakeDebugger();
		const wc = { debugger: f.dbg };
		const session = await answerDialogs(wc, 'dismiss');

		keys.add(/var K = "(__m[0-9a-f]+)"/.exec(f.sent.find(([m]) => m === 'Page.addScriptToEvaluateOnNewDocument')[1].source)[1]);
		session.stop();
		endDialogGuard(wc);
		await tick();
	}
	assert.equal(keys.size, 3, 'a different key each time');
	for (const k of keys) assert.match(k, /^__m[0-9a-f]{18}$/);
	assert.deepEqual(cleanRead(''), { log: [], more: 0 });
	assert.deepEqual(cleanRead('not json'), { log: [], more: 0 });
	assert.deepEqual(cleanRead('x'.repeat(30_000)), { log: [], more: 0 }, 'too long: ignored');
	const forged = cleanRead(JSON.stringify({ log: [{ type: 'alert', message: 'ok\nline' }, { type: 'confirm', message: 'a'.repeat(900) }, ...Array(30).fill({ type: 'alert', message: 'y' })], more: 1e12 }));

	assert.equal(forged.log.length, 10, 'cut to ten');
	assert.deepEqual(forged.log[0], { message: 'ok\\nline', type: 'alert' });
	assert.equal(forged.log[1].message.length, 500, 'every field cut');
	const junk = cleanRead(JSON.stringify({ log: [{ type: 'rm -rf', message: 'x' }, null, 5, 'alert', { type: 'prompt' }, { type: 'alert', message: { toString: 1 } }] }));

	assert.deepEqual(junk.log.map((d) => d.type), ['prompt', 'alert'], 'only the three kinds, whatever else the page put in');
	assert.equal(forged.more, 1_000_000, 'the count is clamped');
	assert.equal(cleanRead(JSON.stringify({ log: [], more: 'lots' })).more, 0);
	assert.equal(cleanRead(JSON.stringify({ log: [], more: -5 })).more, 0);
});

test('the guard arms the page when a call starts, keeps it armed for the linger, disarms it when it ends, and removes the script it added', async () => {
	const f = fakeDebugger();
	const wc = { debugger: f.dbg };
	const before = Date.now();
	const session = await answerDialogs(wc, 'accept', { linger: 5000, onLate: () => {} });
	const adds = () => f.sent.filter(([m]) => m === 'Page.addScriptToEvaluateOnNewDocument').map(([, p]) => p);

	assert.equal(adds().length, 1);
	assert.equal(adds()[0].runImmediately, true);
	assert.match(adds()[0].source, /var K = "__m[0-9a-f]+"/);
	assert.match(adds()[0].source, /st\.accept = true;/);
	assert.ok(Number(/st\.until = (\d+);/.exec(adds()[0].source)[1]) >= before + 70_000, 'armed for the length of a call');
	session.stop();
	await tick();
	assert.equal(adds().length, 2, 're-armed for the linger');
	assert.ok(Number(/st\.until = (\d+);/.exec(adds()[1].source)[1]) <= Date.now() + 5000);
	assert.ok(f.sent.some(([m]) => m === 'Page.removeScriptToEvaluateOnNewDocument'), 'the earlier script was removed first');
	endDialogGuard(wc);
	await tick();
	assert.equal(f.sent.filter(([m]) => m === 'Page.removeScriptToEvaluateOnNewDocument').length, 2, 'and the last one when it ended');
	assert.ok(f.sent.some(([m, p]) => m === 'Runtime.evaluate' && /until = 0/.test(p.expression)), 'the page was disarmed');
	assert.equal(f.dbg.attached, false);
});

test('what the shim kept during a call is told in its answer, and what it kept after an earlier call is handed to onLate at the next call', async () => {
	const f = fakeDebugger();
	const wc = { debugger: f.dbg };
	const late = [];

	f.dbg.kept.push({ message: 'opened after the last call', type: 'alert' });
	const session = await answerDialogs(wc, 'dismiss', { linger: 0, onLate: (d) => late.push(d) });

	assert.deepEqual(late, [{ message: 'opened after the last call', type: 'alert' }]);
	f.dbg.kept.push({ message: 'during\nthe call', type: 'confirm' });
	await session.collect();
	assert.deepEqual(session.stop(), [{ message: 'during\\nthe call', type: 'confirm' }]);
});

test('an unwatched or ended guard has nothing to collect, and collect never throws', async () => {
	const f = fakeDebugger({ failEnable: 2 });
	const session = await answerDialogs({ debugger: f.dbg }, 'dismiss');

	assert.equal(session.failed, true);
	assert.equal(session.collect, undefined);
	const g = fakeDebugger();
	const wc = { debugger: g.dbg };
	const running = await answerDialogs(wc, 'dismiss');

	endDialogGuard(wc);
	await running.collect();
	assert.deepEqual(running.stop(), []);
});

// ---- one queue for everything done to the page; frames; accept; goto ----

test('arming, re-arming and ending that overlap on a slow debugger never remove a script twice, never leave one behind, and never arm the page again after the guard ended', async () => {
	const f = fakeDebugger();
	const wc = { debugger: f.dbg };
	const first = await answerDialogs(wc, 'dismiss', { linger: 5000, onLate: () => {} });

	f.dbg.slow = 4; // from now on every command takes a moment: the calls below overlap
	const second = answerDialogs(wc, 'accept'); // arms (awaits its turn)

	first.stop(); // re-arms without waiting
	await new Promise((r) => setTimeout(r, 1));
	endDialogGuard(wc); // ends while those are still in flight (the person took over)
	await second;
	await new Promise((r) => setTimeout(r, 200));
	assert.equal(f.dbg.badRemoves, 0, 'no script was removed twice');
	assert.equal(f.dbg.live.size, 0, 'no script is left behind');
	const evaluations = f.sent.map(([m, p], i) => [i, m, p]).filter(([, m, p]) => m === 'Runtime.evaluate' && /until = 0/.test(p.expression));

	assert.ok(evaluations.length >= 1, 'and the page was disarmed');
	const lastDisarm = evaluations.at(-1)[0];

	assert.equal(f.sent.slice(lastDisarm).some(([m]) => m === 'Page.addScriptToEvaluateOnNewDocument'), false, 'nothing armed it again after that');
	assert.equal(f.dbg.attached, false);
});

test('frames: the disarm and the read reach every frame the guard knows, and a dialog answered in an iframe is told too', async () => {
	const f = fakeDebugger();
	const wc = { debugger: f.dbg };
	const session = await answerDialogs(wc, 'dismiss');

	f.frame(11); // the top document
	f.frame(12); // an iframe of the same process
	f.dbg.keptIn[11] = [{ message: 'in the top page', type: 'alert' }];
	f.dbg.keptIn[12] = [{ message: 'in the iframe', type: 'confirm' }];
	await session.collect();
	assert.deepEqual(session.stop().map((d) => d.message).sort(), ['in the iframe', 'in the top page']);
	endDialogGuard(wc);
	await tick();
	const disarmed = (id) => f.sent.some(([m, p]) => m === 'Runtime.evaluate' && p.contextId === id && /until = 0/.test(p.expression));

	assert.equal(disarmed(11), true);
	assert.equal(disarmed(12), true, 'the iframe is disarmed too: the person\'s own dialogs there are not dismissed');
});

test('a call that said accept does not leave the page on accept for one that did not: stopping re-arms for the NEWEST call still running', async () => {
	const f = fakeDebugger();
	const wc = { debugger: f.dbg };
	const accepting = await answerDialogs(wc, 'accept');
	const dismissing = await answerDialogs(wc, 'dismiss');
	const arms = () => f.sent.filter(([m]) => m === 'Page.addScriptToEvaluateOnNewDocument').map(([, p]) => /st\.accept = (true|false);/.exec(p.source)[1]);

	assert.deepEqual(arms(), ['true', 'false'], 'the later call sets its own answer');
	accepting.stop();
	await tick();
	assert.equal(arms().at(-1), 'false', 'the accepting call ended: the page answers as the dismissing one asked');
	dismissing.stop();
});

test('goto reports what its dialogs said like every other call (it collects before it stops)', () => {
	const src = fs.readFileSync(path.join(__dirname, '../browser/controller.js'), 'utf8');

	assert.match(src, /async function goto\([\s\S]*?await answering\.collect\?\.\(\);[\s\S]*?answering\.stop\(\)/);
});

// ---- a page that does not answer must never hold the guard, or the release of the debugger ----

test('a page whose main thread is busy (Runtime.evaluate and Page.addScript never answer): the call still returns, and ending still lets the debugger go', async () => {
	const f = fakeDebugger();
	const wc = { debugger: f.dbg };

	f.dbg.hang = new Set(['Runtime.evaluate', 'Page.addScriptToEvaluateOnNewDocument']);
	const began = Date.now();
	const session = await answerDialogs(wc, 'dismiss', { linger: 60_000, onLate: () => {}, stepMs: 30 });

	assert.ok(Date.now() - began < 1500, 'the call did not wait for the busy page');
	await session.collect(); // reading it times out too, and never throws
	session.stop();
	endDialogGuard(wc);
	await new Promise((r) => setTimeout(r, 250));
	assert.equal(f.dbg.attached, false, 'the debugger was released although nothing ever answered');
	assert.equal(f.handlers.message.length, 0);
});

test('a linger re-arm that hangs does not stop ending from releasing the debugger, and a guard made meanwhile takes over holding it', async () => {
	const f = fakeDebugger();
	const wc = { debugger: f.dbg };
	const first = await answerDialogs(wc, 'dismiss', { linger: 60_000, onLate: () => {}, stepMs: 30 });

	f.dbg.hang = new Set(['Page.addScriptToEvaluateOnNewDocument']); // from now on the page is busy
	first.stop(); // the re-arm for the linger is queued and hangs
	endDialogGuard(wc); // the person took over
	const newer = await answerDialogs(wc, 'dismiss', { stepMs: 30 }); // a call comes in before the old guard has finished: it finds the debugger still attached

	await new Promise((r) => setTimeout(r, 250));
	assert.equal(f.dbg.attached, true, 'not let go from under the new guard: it was handed the holding');
	newer.stop();
	await new Promise((r) => setTimeout(r, 250));
	assert.equal(f.dbg.attached, false, 'and the new guard let it go at its end');
});

test('a new script is added BEFORE the old one is removed, and what the page kept since the last call is handed on (not lost) when the guard disarms it', async () => {
	const f = fakeDebugger();
	const wc = { debugger: f.dbg };
	const late = [];
	const session = await answerDialogs(wc, 'dismiss', { linger: 60_000, onLate: (d) => late.push(d) });

	session.stop();
	await tick();
	const order = f.sent.map(([m]) => m).filter((m) => /ScriptToEvaluateOnNewDocument/.test(m));

	assert.deepEqual(order, ['Page.addScriptToEvaluateOnNewDocument', 'Page.addScriptToEvaluateOnNewDocument', 'Page.removeScriptToEvaluateOnNewDocument'], 'add, add, then remove the first');
	f.dbg.kept.push({ message: 'opened while nobody asked', type: 'alert' });
	endDialogGuard(wc);
	await tick();
	assert.deepEqual(late, [{ message: 'opened while nobody asked', type: 'alert' }], 'read before the shim was removed');
	assert.equal(f.dbg.live.size, 0);
});

test('disarming deletes the shim\'s property from the page (the guard leaves nothing behind), and the page can see the property while it is armed (this is not hidden)', () => {
	const page = pageWithShim();

	page.arm(Date.now() + 60_000, false);
	assert.ok(page.state(), 'present while armed: a page can find it');
	page.disarm();
	assert.equal(page.state(), undefined, 'gone after the disarm');
	page.arm(Date.now() + 60_000, false);
	assert.equal(page.window.confirm('again'), false, 'and arming again works');
});

test('the action counter is taken INSIDE the dialog wrapper, so a bypass placed after the dispatch is not counted as guarded', () => {
	const src = fs.readFileSync(path.join(__dirname, '../browser/controller.js'), 'utf8');

	assert.match(src, /const open = \(answer\) => \{\s*guardedRuns\[action\] = \(guardedRuns\[action\] \?\? 0\) \+ 1;\s*return dialogsFor\(/);
	assert.equal((src.match(/guardedRuns\[action\] = /g) || []).length, 1, 'one place only');
	assert.equal(/guardedRuns\[action\][^\n]*\n\s*\n\s*return await withDialogGuard/.test(src), false, 'not at the dispatch');
});
