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

test('a browser download goes to its chat with the token, or to the app folder when no chat drove the tab (C-359)', async () => {
	const { postBrowserDownload } = require('../store-token');
	const calls = [];
	const saved = await postBrowserDownload(fakeFetch(calls), 'http://store.test:1', 'http://ui.test:2', 'chat-9', { staged: 'a.part', name: 'x.csv', host: 'h.example.com' });

	assert.equal(calls[1].url, 'http://store.test:1/api/chats/chat-9/browser-downloads');
	assert.equal(calls[1].init.headers['x-margin-ui'], 'tok-9');
	assert.deepEqual(saved, { path: '/p' });
	await postBrowserDownload(fakeFetch(calls), 'http://store.test:1', 'http://ui.test:2', null, { staged: 'a.part', name: 'x.csv', host: 'h.example.com' });
	assert.equal(calls[3].url, 'http://store.test:1/api/browser-downloads');
	await assert.rejects(postBrowserDownload(async (url) => (url.endsWith('ui-token') ? { ok: true, json: async () => ({ token: 't' }) } : { ok: false, status: 400, json: async () => ({ error: 'that is not a chat' }) }), 'http://s.test', 'http://u.test', 'x', {}), /not a chat/);
});
