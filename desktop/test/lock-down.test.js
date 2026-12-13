// The wiring that keeps a page the model wrote inside its box, tested with a fake window: remove any one call in lock-down.js and a test here fails.
const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const { lockDownChatWindow } = require('../lock-down.js');

function fakes() {
	const calls = { webrtc: [], opened: [] };
	const main = { osProcessId: 1, name: '', parent: null, framesInSubtree: [] };
	const webContents = Object.assign(new EventEmitter(), {
		mainFrame: main,
		setWebRTCIPHandlingPolicy: (p) => calls.webrtc.push(p),
		setWindowOpenHandler: (fn) => { calls.openHandler = fn; }
	});
	const session = {
		setPermissionRequestHandler: (fn) => { calls.request = fn; },
		setPermissionCheckHandler: (fn) => { calls.check = fn; }
	};

	lockDownChatWindow(webContents, session, { onOpenExternal: (u) => calls.opened.push(u) });

	return { calls, webContents, session };
}

test('WebRTC is limited to proxied traffic', () => {
	assert.deepEqual(fakes().calls.webrtc, ['disable_non_proxied_udp']);
});

test('a permission is granted to the page itself and never to a frame inside it', () => {
	const { calls } = fakes();
	const answers = [];

	calls.request(null, 'media', (ok) => answers.push(ok), { isMainFrame: true });
	calls.request(null, 'media', (ok) => answers.push(ok), { isMainFrame: false });
	assert.deepEqual(answers, [true, false]);
	assert.equal(calls.check(null, 'media', 'x', { isMainFrame: true }), true);
	assert.equal(calls.check(null, 'media', 'x', { isMainFrame: false }), false);
});

test('a sub-frame may only show its own inline page; the main frame is left to will-navigate', () => {
	const { webContents } = fakes();
	const top = webContents.mainFrame ?? (webContents.mainFrame = {});
	const child = { parent: top };
	const run = (details) => { let stopped = false; webContents.emit('will-frame-navigate', { frame: child, ...details, preventDefault: () => { stopped = true; } }); return stopped; };

	assert.equal(run({ isMainFrame: false, url: 'http://evil.example/' }), true);
	assert.equal(run({ isMainFrame: false, url: 'data:text/html,x' }), true);
	assert.equal(run({ isMainFrame: false, url: 'about:srcdoc' }), false);
	assert.equal(run({ isMainFrame: false, url: 'about:blank' }), false);
	assert.equal(run({ isMainFrame: true, url: 'http://127.0.0.1:1/' }), false);
	// a frame INSIDE a drawing (not a direct child of the chat page) may not show even its inline page
	assert.equal(run({ isMainFrame: false, url: 'about:srcdoc', frame: { parent: child } }), true);
	assert.equal(run({ isMainFrame: false, url: 'about:blank', frame: { parent: child } }), true);
	assert.equal(run({ isMainFrame: false, url: 'about:srcdoc', frame: null }), true);
});

test('a new window is always refused; a web address goes to the real browser through the callback', () => {
	const { calls } = fakes();

	assert.deepEqual(calls.openHandler({ url: 'https://example.org/' }), { action: 'deny' });
	assert.deepEqual(calls.opened, ['https://example.org/']);
});

test('drawing frames are recorded for the kill', () => {
	const { webContents } = fakes();

	assert.ok(webContents.listenerCount('frame-created') >= 1);
	assert.ok(webContents.listenerCount('did-start-navigation') >= 1);
});
