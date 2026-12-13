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
	// a new window is never opened by a page; a web address goes to the real browser
	webContents.setWindowOpenHandler(({ url }) => {
		if (hooks.onOpenExternal) hooks.onOpenExternal(url);

		return { action: 'deny' };
	});
	// a sandboxed frame can navigate ITSELF (will-navigate only sees the main frame): only its own inline page is allowed, and only for a direct child
	webContents.on('will-frame-navigate', (event) => {
		// only a DIRECT child of the chat page (a drawing's own frame) may show its inline page: a frame a drawing makes inside
		// itself would get fresh browser classes (WebRTC) that the drawing's own page script never touched
		const direct = Boolean(event.frame) && event.frame.parent === webContents.mainFrame;

		if (event.isMainFrame || (direct && isAllowedFrameUrl(event.url))) return;

		event.preventDefault();

		if (hooks.onFrameStopped) hooks.onFrameStopped();
	});
	// the drawing frames, recorded under the names the app gave them, for the kill
	trackExplainFrames(webContents);
}

module.exports = { lockDownChatWindow };
