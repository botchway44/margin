'use strict';
// C-265: the desktop app's "open this folder" call carries the page token, asked for with the app's own origin.
const test = require('node:test');
const assert = require('node:assert/strict');
const { postWorkspace } = require('../store-token');

function fakeFetch(calls) {
	return async (url, init) => {
		calls.push({ url, init });
		return url.endsWith('/api/ui-token') ? { ok: true, status: 200, json: async () => ({ token: 'tok-9' }) } : { ok: true, status: 200, json: async () => ({ path: '/p' }) };
	};
}

test('the workspace call sends the token it was given for the app origin', async () => {
	const calls = [];
	await postWorkspace(fakeFetch(calls), 'http://store.test:1', 'http://ui.test:2/x', '/p');
	assert.equal(calls[0].url, 'http://store.test:1/api/ui-token');
	assert.equal(calls[0].init.headers.Origin, 'http://ui.test:2');
	assert.equal(calls[1].url, 'http://store.test:1/api/workspace');
	assert.equal(calls[1].init.headers['x-margin-ui'], 'tok-9');
	assert.equal(JSON.parse(calls[1].init.body).path, '/p');
});

test('a store that will not give the token stops the call before any workspace request', async () => {
	const calls = [];
	const refuse = async (url, init) => (calls.push(url), { ok: false, status: 403, json: async () => ({ error: 'no' }) });
	await assert.rejects(postWorkspace(refuse, 'http://s.test', 'http://u.test', '/p'), /no/);
	assert.equal(calls.length, 1);
});
