// Everything that keeps a page the model wrote (a sandboxed frame inside the chat page) inside its box, in ONE place so a test can
// check each call: what main.js does for the chat window, nothing else.
const { isAllowedFrameUrl, isMainFramePermission } = require('./lib');
const { trackExplainFrames } = require('./explain-kill');

/**
 * @param {*} webContents the chat window's web contents
 * @param {*} session its session
 * @param {{ onOpenExternal?: (url: string) => void, onFrameStopped?: () => void }} hooks
 */
function lockDownChatWindow(webContents, session, hooks = {}) {
	// WebRTC would let a page name a STUN or TURN server and reach it: no content security policy governs it. Only proxied traffic.
	webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
	// a permission (microphone, camera, notifications) is for the chat page itself, never a frame inside it
	session.setPermissionRequestHandler((_wc, _permission, callback, details) => callback(isMainFramePermission(details)));
	session.setPermissionCheckHandler((_wc, _permission, _origin, details) => isMainFramePermission(details));
	// No request hook and no proxy is set here on purpose: any webRequest listener makes Electron answer a test's page.route().fulfill() with status 0, and a
	// session proxy replaces the person's own. The whiteboard's font fallback (esm.sh) is rewritten at build time instead (docs/SECURITY.md, The whiteboard).
	// a new window is never opened by a page; a web address goes to the real browser
	webContents.setWindowOpenHandler(({ url }) => {
		if (hooks.onOpenExternal) hooks.onOpenExternal(url);

		return { action: 'deny' };
	});
	// a sandboxed frame can navigate ITSELF (will-navigate only sees the main frame): only its own inline page is allowed, and only for a direct child
	webContents.on('will-frame-navigate', (event) => {
		// only a DIRECT child of the chat page (a drawing's own frame) may show its inline page. This is a narrowing of what a frame
		// may navigate to; it does NOT stop a drawing's nested srcdoc or javascript: frame from running script (those loads are
		// not reported here). That is stopped by the preload in every frame (preload.js) and by the page's policy (no 'unsafe-inline' script).
		const direct = Boolean(event.frame) && event.frame.parent === webContents.mainFrame;

		if (event.isMainFrame || (direct && isAllowedFrameUrl(event.url))) return;

		event.preventDefault();

		if (hooks.onFrameStopped) hooks.onFrameStopped();
	});
	// the drawing frames, recorded under the names the app gave them, for the kill
	trackExplainFrames(webContents);
}

/** True only when the message comes from the chat page's own top frame: a frame inside it (a drawing) is never "the chat". */
function fromChatPage(win, event) {
	return Boolean(win) && !win.isDestroyed() && event.sender === win.webContents && Boolean(event.senderFrame) && event.senderFrame === win.webContents.mainFrame;
}

module.exports = { lockDownChatWindow, fromChatPage };
