const { contextBridge, ipcRenderer } = require('electron');

// The toolbar page may only ask for the things its buttons do, and hear the browser's state.
contextBridge.exposeInMainWorld('bar', {
	navigate: (url) => ipcRenderer.send('bar:navigate', url),
	newTab: () => ipcRenderer.send('bar:new-tab'),
	switchTab: (id) => ipcRenderer.send('bar:switch-tab', id),
	closeTab: (id) => ipcRenderer.send('bar:close-tab', id),
	back: () => ipcRenderer.send('bar:back'),
	reload: () => ipcRenderer.send('bar:reload'),
	setPaused: (paused) => ipcRenderer.send('bar:paused', paused),
	onState: (callback) => ipcRenderer.on('bar:state', (_event, state) => callback(state)),
	state: () => ipcRenderer.invoke('bar:get-state')
});
