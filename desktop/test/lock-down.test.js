// The wiring that keeps a page the model wrote inside its box, tested with a fake window: remove any one call in lock-down.js and a test here fails.
const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const vm = require('node:vm');
const { BOARD_FONT_HOSTS, BOARD_FONT_PAC, fromChatPage, lockDownChatWindow } = require('../lock-down.js');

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
		setPermissionCheckHandler: (fn) => { calls.check = fn; },
		// a webRequest hook must NEVER be registered: it makes Electron answer every page.route().fulfill() with status 0 (every scripted spec)
		webRequest: new Proxy({}, { get: () => () => { throw new Error('a webRequest hook was registered'); } }),
		setProxy: (config) => { calls.proxy = config; return Promise.resolve(); }
	};

	lockDownChatWindow(webContents, session, { onOpenExternal: (u) => calls.opened.push(u) });

	return { calls, webContents, session };
}

test('the whiteboard library\'s last-resort font host goes to a proxy that is not there, every other address goes direct, and no webRequest hook is registered', () => {
	const { calls } = fakes();
	const pac = decodeURIComponent(calls.proxy.pacScript.split(',').slice(1).join(','));
	const glob = (h, g) => (g.startsWith('*') ? h.endsWith(g.slice(1)) : h === g);
	const where = (host) => vm.runInNewContext(`${pac}; FindProxyForURL('https://${host}/x', '${host}')`, { shExpMatch: glob });

	assert.equal(calls.proxy.mode, 'pac_script');
	assert.equal(calls.proxy.pacScript, BOARD_FONT_PAC);
	assert.deepEqual(BOARD_FONT_HOSTS, ['esm.sh', '*.esm.sh']);
	assert.equal(where('esm.sh'), 'PROXY 127.0.0.1:9');
	assert.equal(where('cdn.esm.sh'), 'PROXY 127.0.0.1:9');
	assert.equal(where('127.0.0.1'), 'DIRECT');
	assert.equal(where('example.com'), 'DIRECT');
	assert.equal(where('notesm.sh'), 'DIRECT');
});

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

// NOTE: this tests the narrowing rule only. In real Electron a drawing's nested srcdoc / javascript: frame is NOT reported here. Two other
// barriers stop those, each proven in explain-kill.mjs: the page policy (nonce, no 'unsafe-inline') for a javascript: frame (realm-jsurl),
// and the preload that strips WebRTC in every frame for a srcdoc frame whose script copied the page nonce (realm-srcdoc).
test('a sub-frame may only show its own inline page, and only as a direct child; the main frame is left to will-navigate', () => {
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

test('a message counts as the chat only from the chat page\'s top frame, not from a frame inside it', () => {
	const mainFrame = {};
	const win = { isDestroyed: () => false, webContents: { mainFrame } };

	assert.equal(fromChatPage(win, { sender: win.webContents, senderFrame: mainFrame }), true);
	assert.equal(fromChatPage(win, { sender: win.webContents, senderFrame: { parent: mainFrame } }), false);
	assert.equal(fromChatPage(win, { sender: win.webContents, senderFrame: null }), false);
	assert.equal(fromChatPage(win, { sender: {}, senderFrame: mainFrame }), false);
	assert.equal(fromChatPage(null, { sender: win.webContents, senderFrame: mainFrame }), false);
	assert.equal(fromChatPage({ ...win, isDestroyed: () => true }, { sender: win.webContents, senderFrame: mainFrame }), false);
});
