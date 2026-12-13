const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const { killExplainFrame, trackExplainFrames } = require('../explain-kill.js');

const NAME = 'explain-0123456789abcdef';
const ENDED = [];
const kill = (pid, sig) => ENDED.push([pid, sig]);

/** A window as the main process sees it: a top frame, frames under it, and events. `make` creates a frame the way the page does. */
function world() {
	const main = { osProcessId: 100, name: '', parent: null, framesInSubtree: [] };
	const sender = Object.assign(new EventEmitter(), { mainFrame: main });
	const frames = [];

	main.framesInSubtree = [main];
	trackExplainFrames(sender);

	return {
		main,
		sender,
		event: { sender, senderFrame: main },
		make(name, pid, parent = main) {
			const f = { name, osProcessId: pid, parent };

			frames.push(f);
			main.framesInSubtree.push(f);
			sender.emit('frame-created', {}, { frame: f });

			return f;
		}
	};
}

test('ends the process of a drawing frame that has one of its own', () => {
	ENDED.length = 0;
	const w = world();

	w.make(NAME, 200);
	assert.deepEqual(killExplainFrame(w.event, NAME, kill), { ok: true });
	assert.deepEqual(ENDED, [[200, 'SIGKILL']]);
});

test('a page that renames its own frame cannot dodge the kill: the frame is found by the name the app gave it', () => {
	ENDED.length = 0;
	const w = world();
	const f = w.make(NAME, 200);

	f.name = 'x'; // window.name = 'x' inside the page
	assert.deepEqual(killExplainFrame(w.event, NAME, kill), { ok: true });
	assert.deepEqual(ENDED, [[200, 'SIGKILL']]);
	// and the new name is not a way in: only recorded names count
	assert.equal(killExplainFrame(w.event, 'explain-aaaaaaaaaaaaaaaa', kill).ok, false);
});

test('a page cannot take over the name of another frame: the first one recorded keeps it', () => {
	ENDED.length = 0;
	const w = world();

	w.make(NAME, 200);
	w.make(NAME, 300);
	killExplainFrame(w.event, NAME, kill);
	assert.deepEqual(ENDED, [[200, 'SIGKILL']]);
});

test('only frames directly under the window are recorded (not one a page made inside its own frame)', () => {
	ENDED.length = 0;
	const w = world();
	const outer = w.make('explain-1111111111111111', 200);

	w.make(NAME, 300, outer);
	assert.equal(killExplainFrame(w.event, NAME, kill).ok, false);
	assert.deepEqual(ENDED, []);
});

test('a frame is also recorded when it first navigates, in case its name was not known when it was created', () => {
	ENDED.length = 0;
	const w = world();
	const f = { name: '', osProcessId: 200, parent: w.main };

	w.main.framesInSubtree.push(f);
	w.sender.emit('frame-created', {}, { frame: f });
	f.name = NAME;
	w.sender.emit('did-start-navigation', { frame: f, isMainFrame: false });
	assert.equal(killExplainFrame(w.event, NAME, kill).ok, true);
});

test('never ends the app: a frame in the main process is refused', () => {
	ENDED.length = 0;
	const w = world();

	w.make(NAME, 100);
	assert.equal(killExplainFrame(w.event, NAME, kill).ok, false);
	assert.deepEqual(ENDED, []);
});

test("only the window's own top frame may ask", () => {
	ENDED.length = 0;
	const w = world();

	w.make(NAME, 200);
	assert.equal(killExplainFrame({ sender: w.sender, senderFrame: { name: 'other' } }, NAME, kill).ok, false);
	assert.equal(killExplainFrame({ sender: w.sender, senderFrame: null }, NAME, kill).ok, false);
	assert.deepEqual(ENDED, []);
});

test('only names in the shape the app gives, and only frames that were recorded', () => {
	ENDED.length = 0;
	const w = world();

	w.make(NAME, 200);
	w.make('some-other-frame', 201);

	for (const bad of ['some-other-frame', 'explain-', 'explain-UPPER123456', '../x', '', 5, null, undefined, 'explain-ffffffffffffffff']) {
		assert.equal(killExplainFrame(w.event, bad, kill).ok, false, String(bad));
	}
	assert.deepEqual(ENDED, []);
});

test('a failing kill, or a frame that is gone, is reported, not thrown', () => {
	const w = world();
	const f = w.make(NAME, 200);

	assert.equal(killExplainFrame(w.event, NAME, () => { throw new Error('no'); }).ok, false);
	Object.defineProperty(f, 'osProcessId', { get() { throw new Error('destroyed'); } });
	assert.equal(killExplainFrame(w.event, NAME, kill).ok, false);
});
