'use strict';
// helpers/request-normalise.mjs changes only what must vary between runs, and finds what slipped through.
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');

const load = () => import('./helpers/request-normalise.mjs');
const places = { data: '/tmp/margin-stack-x/data', stack: '/tmp/margin-stack-x', store: 'http://127.0.0.1:50111', tmp: ['/tmp/proj-y'], ui: 'http://127.0.0.1:50222' };

test('folders, ports, ids and fence tokens are replaced; ids are numbered by first appearance; words are untouched', async () => {
	const { normaliser } = await load();
	const n = normaliser(places);
	const id1 = '11111111-1111-4111-8111-111111111111';
	const id2 = '22222222-2222-4222-8222-222222222222';
	const out = n.value({ a: [`notes in /tmp/margin-stack-x/data/workspaces/c-8c21c849/chats/${id1}/work and /tmp/proj-y/a.txt`, `store 127.0.0.1:50111 page 127.0.0.1:50222 ${id2} ${id1}`, '<pins-0123456789abcdef01234567>', 'conv_id: x | updated 2026-12-18T02:36:09+00:00 | 3 messages', 'plain words stay'] });

	assert.deepEqual(out, { a: ['notes in <DATA>/workspaces/<WS>/chats/<ID-1>/work and <TMP>/a.txt', 'store <STORE> page <UI> <ID-2> <ID-1>', '<pins-TOKEN>', 'conv_id: x | updated <NOW> | 3 messages', 'plain words stay'] });
});

test('leftovers finds a uuid, a port, a time, a random token and the real home folder, and is empty for a clean text', async () => {
	const { leftovers } = await load();

	assert.deepEqual(leftovers('{"a":"<DATA>/x <ID-1> pins-TOKEN 3 items"}'), []);
	assert.equal(leftovers('11111111-1111-4111-8111-111111111111').length, 1);
	assert.equal(leftovers('http://127.0.0.1:8124').length, 1);
	assert.equal(leftovers('/data/workspaces/c-8c21c849/chats').length, 1);
	assert.equal(leftovers('at 1760000000000').length, 1);
	assert.equal(leftovers('<pins-0123456789abcdef01234567>').length, 1);
	assert.equal(leftovers(`in ${os.homedir()}/x`).length, 1);
	assert.equal(leftovers(`at ${new Date().toISOString()}`).length, 1);
	assert.deepEqual(leftovers('at 2025-10-09T08:54:20+00:00'), []);
});
