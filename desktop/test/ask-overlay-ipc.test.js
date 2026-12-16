// What the ask overlay's views may say (desktop/browser/ask-overlay-ipc.js): short lists, finite numbers in range, an id that is a short string, a text of at most 1,000 characters.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MAX_COMMENT, createDrag, readSend, readState } = require('../browser/ask-overlay-ipc');

test('a channel that is not on the list is nothing, whatever it carries', () => {
	for (const channel of ['ask-toolbar:eval', 'ask-overlay:navigate', 'desktop:browser', '', undefined, 5]) assert.equal(readSend(channel, { name: 'select' }), null);
});

test('tools are a few names', () => {
	for (const name of ['select', 'area', 'draw', 'shape', 'text', 'trash', 'add', 'close', 'collapse', 'expand']) assert.deepEqual(readSend('ask-toolbar:tool', { name }), { channel: 'ask-toolbar:tool', name });
	for (const bad of ['', 'eval', 'SELECT', 5, null, undefined, ['select'], { toString: () => 'select' }]) assert.equal(readSend('ask-toolbar:tool', { name: bad }), null);
	assert.equal(readSend('ask-toolbar:tool', null), null);
	assert.equal(readSend('ask-toolbar:tool', 'select'), null);
});

test('a colour is an index into the six', () => {
	assert.deepEqual(readSend('ask-toolbar:colour', { i: 5 }), { channel: 'ask-toolbar:colour', i: 5 });
	for (const bad of [-1, 6, 1.5, NaN, '2', null]) assert.equal(readSend('ask-toolbar:colour', { i: bad }), null);
});

test('sizes are finite numbers from 0 to 5000', () => {
	const ok = { w: 400, h: 120, tx: 0, ty: 60, tw: 400, th: 44 };

	assert.deepEqual(readSend('ask-toolbar:size', ok), { channel: 'ask-toolbar:size', ...ok });
	for (const key of Object.keys(ok)) for (const bad of [-1, 5001, NaN, Infinity, '40', null]) assert.equal(readSend('ask-toolbar:size', { ...ok, [key]: bad }), null, `${key}=${bad}`);
});

test('a drag end carries two finite coordinates in range; a start and a cancel carry nothing', () => {
	assert.deepEqual(readSend('ask-toolbar:drag-end', { x: 10.5, y: -3 }), { channel: 'ask-toolbar:drag-end', x: 10.5, y: -3 });
	for (const bad of [{ x: NaN, y: 1 }, { x: 1, y: Infinity }, { x: 1e9, y: 1 }, { x: '1', y: 1 }, { x: 1 }, {}, null]) assert.equal(readSend('ask-toolbar:drag-end', bad), null, JSON.stringify(bad));
	assert.deepEqual(readSend('ask-toolbar:drag-start', { whatever: 1 }), { channel: 'ask-toolbar:drag-start' });
	assert.deepEqual(readSend('ask-toolbar:drag-cancel', null), { channel: 'ask-toolbar:drag-cancel' });
	assert.deepEqual(readSend('ask-toolbar:reset', undefined), { channel: 'ask-toolbar:reset' });
});

test('a keyboard move is whole pixels, 40 at most', () => {
	assert.deepEqual(readSend('ask-toolbar:nudge', { dx: -8, dy: 0 }), { channel: 'ask-toolbar:nudge', dx: -8, dy: 0 });
	for (const bad of [{ dx: 41, dy: 0 }, { dx: 0.5, dy: 0 }, { dx: 0, dy: NaN }, { dx: '8', dy: 0 }, {}]) assert.equal(readSend('ask-toolbar:nudge', bad), null);
});

test('a comment is a string of at most 1,000 characters for a short id; an empty one is allowed', () => {
	assert.deepEqual(readSend('ask-overlay:submit', { id: 'p1', text: '' }), { channel: 'ask-overlay:submit', id: 'p1', text: '' });
	assert.deepEqual(readSend('ask-overlay:submit', { id: 'p1', text: 'x'.repeat(MAX_COMMENT) })?.text.length, MAX_COMMENT);
	assert.equal(readSend('ask-overlay:submit', { id: 'p1', text: 'x'.repeat(MAX_COMMENT + 1) }), null);
	for (const bad of [{ id: 'p1', text: 5 }, { id: 'p1', text: null }, { id: 'p1', text: { length: 3 } }, { id: '', text: 'a' }, { id: 'x'.repeat(65), text: 'a' }, { id: 7, text: 'a' }, { text: 'a' }]) assert.equal(readSend('ask-overlay:submit', bad), null, JSON.stringify(bad));
	assert.deepEqual(readSend('ask-overlay:cancel', { id: 'p1' }), { channel: 'ask-overlay:cancel', id: 'p1' });
	assert.equal(readSend('ask-overlay:cancel', { id: ['p1'] }), null);
});

test('the chat page\'s state keeps only what is on the list', () => {
	const s = readState({
		toolbar: { colour: 9, hint: 'h'.repeat(500), on: true, palette: ['#fff', 'javascript:1', '#c2410c', 5, '#123456'], pending: 'yes', picking: true, ready: true, tab: 3, tool: 'eval' },
		comment: { id: 'p1', label: 'heading', mode: 'weird', n: 2, preview: 'words', value: 'v'.repeat(2000), evil: '<img onerror=1>' }
	});

	assert.equal(s.toolbar.on, true);
	assert.equal(s.toolbar.colour, 0);
	assert.equal(s.toolbar.hint.length, 200);
	assert.deepEqual(s.toolbar.palette, ['#fff', '#c2410c', '#123456']);
	assert.equal(s.toolbar.pending, false);
	assert.equal(s.toolbar.tool, 'select');
	assert.equal(s.toolbar.tab, 3);
	assert.equal(s.comment.mode, 'pending');
	assert.equal(s.comment.value.length, MAX_COMMENT);
	assert.equal('evil' in s.comment, false);
	assert.equal(readState(null).toolbar.on, false);
	assert.equal(readState({ comment: { id: 5 } }).comment, null);
	assert.equal(readState({ comment: 'x' }).comment, null);
});

test('a drag end without a start is nothing, and a second start is nothing', () => {
	const d = createDrag();

	assert.equal(d.end(), false);
	assert.equal(d.start(), true);
	assert.equal(d.start(), false);
	assert.equal(d.active(), true);
	assert.equal(d.end(), true);
	assert.equal(d.end(), false);
});
