const { contextBridge, ipcRenderer } = require('electron');

// The chat page can ask which folder is open or ask for the folder dialog. Nothing else.
contextBridge.exposeInMainWorld('desktop', {
	isDesktop: true,
	// the window has no native title bar here (main.js): the page draws its own, with Back and Forward beside the traffic lights
	titlebar: process.platform === 'darwin',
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
	// the person chose "Pin Selected Words" in the browser's right-click menu: { text, url, title } (desktop/browser/pin-words.js)
	onPinWords: (callback) => ipcRenderer.on('browser:pin-words', (_event, words) => callback(words)),
	// the control panel (desktop/services/controller.js): status, and start/stop/restart of the store, model, sandbox
	services: { run: (action, args) => ipcRenderer.invoke('desktop:services', action, args) }
});
