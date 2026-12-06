const { contextBridge, ipcRenderer } = require('electron');

// The chat page can ask which folder is open or ask for the folder dialog. Nothing else.
contextBridge.exposeInMainWorld('desktop', {
	isDesktop: true,
	openFolder: () => ipcRenderer.invoke('desktop:open-folder'),
	pickFolder: () => ipcRenderer.invoke('desktop:pick-folder'),
	workspace: () => ipcRenderer.invoke('desktop:workspace')
});
