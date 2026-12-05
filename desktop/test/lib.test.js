const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { folderFromArgv, isInternalUrl, isOpenableExternally, windowTitle } = require('../lib');

const app = path.resolve(__dirname, '..');

test('folderFromArgv ignores the app itself and flags', () => {
	assert.equal(folderFromArgv(['electron', '.'], app), null);
	assert.equal(folderFromArgv(['electron', app], '/'), null);
	assert.equal(folderFromArgv(['electron', '.', '--inspect=5858'], app), null);
});

test('folderFromArgv takes the last folder, resolved against cwd', () => {
	assert.equal(folderFromArgv(['electron', '.', '/work/proj'], app), '/work/proj');
	assert.equal(folderFromArgv(['electron', '.', 'sub/dir'], '/work'), '/work/sub/dir');
	assert.equal(folderFromArgv(['electron', '.', '/a', '/b'], app), '/b');
});

test('only the chat app origin is internal', () => {
	const base = 'http://127.0.0.1:8123';
	assert.equal(isInternalUrl('http://127.0.0.1:8123/#/chat/x', base), true);
	assert.equal(isInternalUrl('http://127.0.0.1:8124/api', base), false);
	assert.equal(isInternalUrl('https://evil.example/', base), false);
	assert.equal(isInternalUrl('not a url', base), false);
});

test('only http(s) links are handed to the real browser', () => {
	assert.equal(isOpenableExternally('https://github.com/openai/mcpfs'), true);
	assert.equal(isOpenableExternally('file:///etc/passwd'), false);
	assert.equal(isOpenableExternally('javascript:alert(1)'), false);
	assert.equal(isOpenableExternally('x-apple.systempreferences:'), false);
});

test('window title shows the folder', () => {
	assert.equal(windowTitle(null), 'Llama Chat');
	assert.equal(windowTitle('/Users/me/proj'), 'Llama Chat - proj (/Users/me/proj)');
});
