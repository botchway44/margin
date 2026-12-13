const test = require('node:test');
const assert = require('node:assert');
const { killExplainFrame } = require('../explain-kill.js');

const main = { osProcessId: 100, framesInSubtree: [], name: '' };
const frame = (name, pid) => ({ name, osProcessId: pid });
const world = (frames) => { main.framesInSubtree = [main, ...frames]; return { sender: { mainFrame: main }, senderFrame: main }; };
const ENDED = [];
const kill = (pid, sig) => ENDED.push([pid, sig]);
const NAME = 'explain-0123456789abcdef';

test('ends the process of a drawing frame that has one of its own', () => {
	ENDED.length = 0;
	assert.deepEqual(killExplainFrame(world([frame(NAME, 200)]), NAME, kill), { ok: true });
	assert.deepEqual(ENDED, [[200, 'SIGKILL']]);
});

test('never ends the app: a frame in the main process is refused', () => {
	ENDED.length = 0;
	assert.equal(killExplainFrame(world([frame(NAME, 100)]), NAME, kill).ok, false);
	assert.equal(killExplainFrame(world([frame(NAME, 0)]), NAME, kill).ok, false);
	assert.deepEqual(ENDED, []);
});

test('only the window\'s own top frame may ask', () => {
	ENDED.length = 0;
	const w = world([frame(NAME, 200)]);

	assert.equal(killExplainFrame({ ...w, senderFrame: frame('other', 300) }, NAME, kill).ok, false);
	assert.equal(killExplainFrame({ ...w, senderFrame: null }, NAME, kill).ok, false);
	assert.deepEqual(ENDED, []);
});

test('only names in the shape the app gives, and only frames that exist', () => {
	ENDED.length = 0;
	const w = world([frame(NAME, 200), frame('some-other-frame', 201)]);

	for (const bad of ['some-other-frame', 'explain-', 'explain-UPPER123456', '../x', '', 5, null, undefined, 'explain-ffffffffffffffff']) {
		assert.equal(killExplainFrame(w, bad, kill).ok, false, String(bad));
	}
	assert.deepEqual(ENDED, []);
});

test('a failing kill is reported, not thrown', () => {
	assert.equal(killExplainFrame(world([frame(NAME, 200)]), NAME, () => { throw new Error('no'); }).ok, false);
});
