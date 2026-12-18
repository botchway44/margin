'use strict';
// helpers/request-normalise.mjs changes only what must vary between runs, keeps differences visible, and finds what slipped through.
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');

const load = () => import('./helpers/request-normalise.mjs');
const places = { data: '/tmp/margin-stack-x/data', stack: '/tmp/margin-stack-x', store: 'http://127.0.0.1:50111', tmp: ['/tmp/s'], ui: 'http://127.0.0.1:50222' };
const id1 = '11111111-1111-4111-8111-111111111111';
const id2 = '22222222-2222-4222-8222-222222222222';

test('folders, ports, ids, workspaces and fence tokens are replaced; words are untouched', async () => {
	const { normaliser } = await load();
	const out = normaliser(places).value({ a: [`notes in /tmp/margin-stack-x/data/workspaces/c-8c21c849/chats/${id1}/work and /tmp/s/a.txt`, `store 127.0.0.1:50111 page localhost:50222 ${id2} ${id1}`, 'conv_id: x | updated 2026-12-18T02:36:09+00:00 | 3 messages', 'plain words stay'] });

	assert.deepEqual(out, { a: ['notes in <DATA>/workspaces/<WS-1>/chats/<ID-1>/work and <TMP>/a.txt', 'store <STORE> page <UI> <ID-2> <ID-1>', 'conv_id: x | updated <NOW> | 3 messages', 'plain words stay'] });
});

test('ids are numbered by first appearance, and an uppercase uuid is the same id as its lowercase', async () => {
	const { normaliser } = await load();

	assert.deepEqual(normaliser(places).value([id2, id1, id2.toUpperCase()]), ['<ID-1>', '<ID-2>', '<ID-1>']);
});

test('two different workspace ids stay two (a request that points at the wrong workspace shows), the same id stays one', async () => {
	const { normaliser } = await load();

	assert.deepEqual(normaliser(places).value(['workspaces/c-aaaaaaaa/chats', 'workspaces/c-bbbbbbbb/chats', 'workspaces/c-aaaaaaaa/work']), ['workspaces/<WS-1>/chats', 'workspaces/<WS-2>/chats', 'workspaces/<WS-1>/work']);
});

test('fence tokens: the opening and closing marker of one block share a number, a second token gets its own', async () => {
	const { normaliser } = await load();
	const a = '0123456789abcdef01234567';
	const b = 'fedcba987654321001234567';

	assert.deepEqual(normaliser(places).value([`<pins-${a}>\n</pins-${a}>`, `<pin-update-${b}>`, `</pins-${b}>`]), ['<pins-TOKEN-1>\n</pins-TOKEN-1>', '<pin-update-TOKEN-2>', '</pins-TOKEN-2>']);
	assert.notDeepEqual(normaliser(places).value([`<pins-${a}>`, `</pins-${b}>`]), normaliser(places).value([`<pins-${a}>`, `</pins-${a}>`]));
});

test('whole paths and whole ports only: /tmp/s does not eat /tmp/sibling, a longer port is not cut, a longer home name is not matched', async () => {
	const { normaliser } = await load();
	const out = normaliser({ ...places, tmp: ['/tmp/s', `${os.homedir()}x`] }).value(['/tmp/sibling/a', '/x/tmp/s', '/tmp/s.txt', 'in /tmp/s.', '127.0.0.1:501112', 'host 127.0.0.1:50111.', `${os.homedir()}2/a`, `${os.homedir()}/a`]);

	assert.deepEqual(out, ['/tmp/sibling/a', '/x/tmp/s', '/tmp/s.txt', 'in <TMP>.', '127.0.0.1:501112', 'host <STORE>.', `${os.homedir()}2/a`, '<HOME>/a']);
});

test('leftovers finds a uuid (also uppercase), a port, localhost, a time, a random token, a workspace id (also bare), a temp folder and the real home folder, and is empty for a clean text', async () => {
	const { leftovers } = await load();
	const one = (t) => assert.equal(leftovers(t).length, 1, t);

	assert.deepEqual(leftovers('{"a":"<DATA>/x <ID-1> pins-TOKEN-1 workspaces/<WS-1> 3 items"}'), []);
	one(id1);
	one(id1.toUpperCase());
	one('http://127.0.0.1:8124');
	one('http://localhost:8124/x');
	one('at 1760000000000');
	one('<pins-0123456789abcdef01234567>');
	one('c-8c21c849');
	one('/data/workspaces/c-8c21c849/chats');
	one('in /var/x/desktop-profile-AbC123/x');
	one('in /var/x/margin-stack-AbC123/x');
	one(`in ${os.homedir()}/x`);
	one(`at ${new Date().toISOString()}`);
	assert.deepEqual(leftovers('at 2025-10-09T08:54:20+00:00'), []);
});
