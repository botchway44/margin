// Everything that keeps a page the model wrote (a sandboxed frame inside the chat page) inside its box, in ONE place so a test can
// check each call: what main.js does for the chat window, nothing else.
const { isAllowedFrameUrl, isMainFramePermission } = require('./lib');
const { trackExplainFrames } = require('./explain-kill');

/** the hosts the whiteboard's library falls back to for fonts (docs/SECURITY.md, The whiteboard) */
const BOARD_FONT_HOSTS = ['esm.sh', '*.esm.sh'];
/** a proxy-autoconfig script: the font hosts go to a proxy that is not listening (the request is made, and fails), everything else goes direct */
const BOARD_FONT_PAC = `data:application/x-ns-proxy-autoconfig;charset=utf-8,${encodeURIComponent(
	`function FindProxyForURL(url, host) { if (${BOARD_FONT_HOSTS.map((h) => `shExpMatch(host, '${h}')`).join(' || ')}) return 'PROXY 127.0.0.1:9'; return 'DIRECT'; }`
)}`;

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
	// The whiteboard (Excalidraw) always lists https://esm.sh/@excalidraw/... as the LAST place to look for a font it does not find in the app's own folder (a Chinese
	// character, whose 12 MB font is not shipped). The board must make no outside request, so that host is sent to a proxy that is not there, for this window's session.
	// Narrow on purpose: every other address goes DIRECT (the chat window has other legitimate callers of the network, and nothing else of the app names this host).
	// NOT session.webRequest.onBeforeRequest: with that hook registered, Electron answers every request a test's page.route().fulfill() serves with status 0.
	session.setProxy({ mode: 'pac_script', pacScript: BOARD_FONT_PAC }).catch(() => {});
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

module.exports = { BOARD_FONT_HOSTS, BOARD_FONT_PAC, lockDownChatWindow, fromChatPage };
