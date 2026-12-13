// A frame inside the chat page (the model's interactive drawing, the code preview) may only ever show its own inline page.
// It must not be sent to an address: a sandbox keeps a page from navigating the app, but not from navigating itself.
const test = require('node:test');
const assert = require('node:assert');
const { isAllowedFrameUrl } = require('../lib.js');

test('a frame may show its own inline page and a blank one', () => {
	assert.equal(isAllowedFrameUrl('about:srcdoc'), true);
	assert.equal(isAllowedFrameUrl('about:blank'), true);
});

test('a frame may not go to any address', () => {
	for (const url of [
		'http://127.0.0.1:8124/api/chats',
		'http://evil.example/',
		'https://evil.example/x',
		'data:text/html,<script>fetch("http://evil.example")</script>',
		'javascript:alert(1)',
		'file:///etc/passwd',
		'blob:http://127.0.0.1:8124/abc',
		'about:srcdoc#x',
		'',
		'not a url'
	]) {
		assert.equal(isAllowedFrameUrl(url), false, url);
	}
});

test('only the chat page itself is granted a browser permission, never a frame inside it', () => {
	const { isMainFramePermission } = require('../lib.js');

	assert.equal(isMainFramePermission({ isMainFrame: true }), true);
	assert.equal(isMainFramePermission({ isMainFrame: false }), false);
	assert.equal(isMainFramePermission({}), false);
	assert.equal(isMainFramePermission(undefined), false);
});
