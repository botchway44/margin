'use strict';
// Key combinations for the model's browser_press (browser/control.js): which are sent as typed and which are refused.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { MAX_WAIT_MS, answerDialogs, parseKey, privateCopy, sendKey, sweepCopies, waitMs } = require('../browser/control');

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

/** A debugger that can be told to fail, and says what was sent to it. */
function fakeDebugger({ failEnable = false } = {}) {
	const listeners = [];
	const sent = [];
	const dbg = {
		attached: false,
		isAttached: () => dbg.attached,
		attach: () => { dbg.attached = true; },
		detach: () => { dbg.attached = false; },
		on: (_name, fn) => listeners.push(fn),
		removeListener: (_name, fn) => listeners.splice(listeners.indexOf(fn), 1),
		sendCommand: async (method, params) => {
			sent.push([method, params]);
			if (failEnable && method === 'Page.enable') throw new Error('busy');
		}
	};

	return { dbg, listeners, sent, open: (type, message) => listeners.forEach((fn) => fn(null, 'Page.javascriptDialogOpening', { message, type })) };
}

test('a dialog is dismissed by default, accepted when asked, and "leave this page?" is NEVER accepted', async () => {
	for (const [answer, type, accept] of [['dismiss', 'confirm', false], ['accept', 'confirm', true], ['accept', 'alert', true], ['accept', 'beforeunload', false], ['dismiss', 'beforeunload', false]]) {
		const f = fakeDebugger();
		const session = await answerDialogs({ debugger: f.dbg }, answer);

		f.open(type, 'Sure?');
		const seen = session.stop();

		assert.deepEqual(seen, [{ message: 'Sure?', type }]);
		assert.deepEqual(f.sent.find(([m]) => m === 'Page.handleJavaScriptDialog')[1], { accept }, `${answer} ${type}`);
		assert.equal(f.dbg.attached, false, 'the debugger is let go after the call');
	}
});

test('the debugger is let go when it cannot be used, and a debugger someone else holds is left alone', async () => {
	const failing = fakeDebugger({ failEnable: true });

	assert.deepEqual((await answerDialogs({ debugger: failing.dbg }, 'dismiss')).stop(), []);
	assert.equal(failing.dbg.attached, false, 'attached by us, Page.enable failed: detached again');
	const held = fakeDebugger();

	held.dbg.attached = true;
	(await answerDialogs({ debugger: held.dbg }, 'dismiss')).stop();
	assert.equal(held.dbg.attached, true, 'not ours: not detached');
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
	assert.deepEqual(f.sent.filter(([m]) => m === 'Page.handleJavaScriptDialog').map(([, p]) => p), [{ accept: false }, { accept: false }]);
	await new Promise((r) => setTimeout(r, 90));
	assert.equal(f.dbg.attached, false, 'let go after the linger');
	assert.equal(f.listeners.length, 0);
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
	assert.equal(f.sent.filter(([m]) => m === 'Page.handleJavaScriptDialog').at(-1)[1].accept, true);
	assert.equal(f.dbg.attached, false);
});
