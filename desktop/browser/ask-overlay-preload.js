// The preload of the ask overlay views (desktop/browser/overlays.js). contextIsolation and sandbox are on, there is no node: the page may only send the few messages the app accepts
// (desktop/browser/ask-overlay-ipc.js checks every one again in the main process) and hear what the app draws.
const { contextBridge, ipcRenderer } = require('electron');

const SEND = new Set(['ask-toolbar:tool', 'ask-toolbar:colour', 'ask-toolbar:size', 'ask-toolbar:drag-start', 'ask-toolbar:drag-end', 'ask-toolbar:drag-cancel', 'ask-toolbar:reset', 'ask-toolbar:nudge', 'ask-overlay:submit', 'ask-overlay:cancel', 'ask-overlay:size']);

contextBridge.exposeInMainWorld('askOverlay', {
	send: (channel, payload) => {
		if (SEND.has(channel)) ipcRenderer.send(channel, payload);
	},
	onRender: (callback) => ipcRenderer.on('ask-overlay:render', (_event, spec) => callback(spec))
});
