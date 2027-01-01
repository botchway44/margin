const { contextBridge, ipcRenderer, webFrame, webUtils } = require('electron');

// Inside a frame (nodeIntegrationInSubFrames is on, main.js): a page the model wrote may make frames of its own, and each gets a
// fresh window with WebRTC, which can reach any TURN server over TCP (no content security policy governs it). This runs before any
// page script of EVERY frame and takes the classes away. A frame gets nothing else from this file: no bridge.
const WEBRTC_CLASSES = ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'RTCSessionDescription', 'RTCIceCandidate', 'RTCRtpSender', 'RTCRtpReceiver', 'RTCRtpTransceiver'];

if (!process.isMainFrame) {
	webFrame.executeJavaScript(`${JSON.stringify(WEBRTC_CLASSES)}.forEach(function (k) { try { Object.defineProperty(window, k, { value: undefined, configurable: false, writable: false }); } catch (e) {} });`);
} else {

// The chat page can ask which folder is open or ask for the folder dialog. Nothing else.
// The first-run page (desktop/firstrun/firstrun.html) is the only page that gets the model-setup bridge. The same file test is in
// firstrun/gate.js (isFirstRunUrl); a sandboxed preload cannot require it, so desktop/test/firstrun-bridge.test.js keeps the two in step.
const onFirstRunPage = /^file:\/\/[^?#]*\/firstrun\/firstrun\.html(?:[?#].*)?$/.test(String(globalThis.location && globalThis.location.href));
const firstrun = (action) => (arg) => ipcRenderer.invoke('desktop:firstrun', action, arg);

contextBridge.exposeInMainWorld('desktop', {
	isDesktop: true,
	// the window has no native title bar here (main.js): the page draws its own, with Back and Forward beside the traffic lights
	titlebar: process.platform === 'darwin',
	// ends the process of an interactive drawing's frame by its name (desktop/explain-kill.js checks who asks and what)
	explain: { killFrame: (name) => ipcRenderer.invoke('desktop:explain-kill', name).then((r) => r.ok === true) },
	// a picture of a region of this window's own side panel, for Area and Draw on text (desktop/capture.js): capture.panel({ x, y, width, height, within })
	capture: { panel: (rect) => ipcRenderer.invoke('desktop:capture-panel', rect) },
	// Show in Finder (desktop/reveal.js): the chat's id and a path RELATIVE to its folder, never a machine path. Resolves { ok: true } or { ok: false, error }
	files: {
		reveal: (chat, path) => ipcRenderer.invoke('desktop:reveal', { chat, path }),
		// where a file the person dropped or picked lives on this Mac, as text ('' when it has no place: a pasted picture). For DISPLAY only: the page keeps it with the attachment and shows it in the Files tab; nothing opens a file by it
		pathOf: (file) => {
			try {
				const found = webUtils.getPathForFile(file);

				return typeof found === 'string' ? found : '';
			} catch {
				return '';
			}
		}
	},
	openFolder: () => ipcRenderer.invoke('desktop:open-folder'),
	pickFolder: (options) => ipcRenderer.invoke('desktop:pick-folder', options),
	workspace: () => ipcRenderer.invoke('desktop:workspace'),
	// the visible browser window the model drives: run('open', { url }) and so on (see desktop/browser/controller.js)
	// the model operating apps on this Mac (desktop/computer/controller.js): every action is checked in the main process
	computer: { run: (action, args) => ipcRenderer.invoke('desktop:computer', action, args) },
	// scheduled jobs (desktop/schedule/controller.js): approve (a native dialog, signed here), status, poll
	schedule: { run: (action, args) => ipcRenderer.invoke('desktop:schedule', action, args) },
	// Google sign-in (desktop/google/controller.js): connect { scopes }, status
	google: { run: (action, args) => ipcRenderer.invoke('desktop:google', action, args) },
	browser: { run: (action, args) => ipcRenderer.invoke('desktop:browser', action, args) },
	// the model opened a page in the app browser: the page opens the side panel's Browser tab to show it
	onShowBrowserPanel: (callback) => ipcRenderer.on('browser:open-panel', () => callback()),
	// what the person did in the ask toolbar or the comment box of the overlay above the live page: { type: 'tool', name } | { type: 'colour', i } | { type: 'submit', id, text } | { type: 'cancel', id } (desktop/browser/overlays.js)
	onAskOverlay: (callback) => {
		const listener = (_event, ev) => callback(ev);

		ipcRenderer.on('browser:ask-overlay', listener);

		return () => ipcRenderer.removeListener('browser:ask-overlay', listener);
	},
	// the person chose "Pin Selected Words" in the browser's right-click menu: { text, url, title } (desktop/browser/pin-words.js)
	onPinWords: (callback) => ipcRenderer.on('browser:pin-words', (_event, words) => callback(words)),
	// the person asked about words selected on the live browser page (right-click item, Ask > Selected words, or Shift+Cmd+A with the page focused): { ok: true, text, url, title } or { ok: false, reason } (desktop/browser/ask.js)
	onAskWords: (callback) => ipcRenderer.on('ask:words', (_event, words) => callback(words)),
	// the person chose Ask About Selection (Shift+Cmd+A) in the Edit menu: the chat page asks about its own selection (main.js)
	onAskShortcut: (callback) => ipcRenderer.on('ask:shortcut', () => callback()),
	// the chat page asks for the model chooser (the same page first run shows) when there is no model that works: openChooser({ reason: 'no-model' | 'missing-file' | 'down' }). desktop/main.js checks who asks and what.
	models: { openChooser: (args) => ipcRenderer.invoke('desktop:models', 'openChooser', args), gaveUp: () => ipcRenderer.invoke('desktop:models', 'gaveUp') },
	// the control panel (desktop/services/controller.js): status, and start/stop/restart of the store, model, sandbox
	services: { run: (action, args) => ipcRenderer.invoke('desktop:services', action, args) },
	// model setup, ONLY on the first-run page: what to show, and the person's clicks. `go` is every click that only changes the screen
	// (continue, tryAgain, chooseAnother, chooseSmaller, back, pick, openLog, moveToApplications). The page never holds the store's token.
	...(onFirstRunPage ? { firstrun: { state: firstrun('state'), start: firstrun('start'), pause: firstrun('pause'), resume: firstrun('resume'), cancel: firstrun('cancel'), skip: firstrun('skip'), pickFile: firstrun('pickFile'), checkAgain: firstrun('checkAgain'), go: (action, arg) => (typeof action === 'string' ? ipcRenderer.invoke('desktop:firstrun', action, arg) : null) } } : {})
});
}
