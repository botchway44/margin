// The chooser opened from Models ("Get another model"): what its window looks like and where "Use this model" goes. Pure, so a node test reads every choice
// (docs/plans/change-model.md 3.1). main.js opens the window and holds the handle; nothing here touches Electron.
'use strict';

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,100}$/;
const SIZE = { width: 760, height: 720, minWidth: 360, minHeight: 480 }; // about the size of Settings; the minimum is below a phone's width so a 390-wide window fits

/**
 * The BrowserWindow options for the chooser: a modal child of the chat window (it cannot be lost behind it, and the chat stays open under it), the SAME webPreferences
 * as the chat window (sandbox on, no node, the same preload, which hands the bridge to the chooser's own file URL only) and the same title bar.
 * @param {*} parent the chat window
 * @param {string} preload absolute path of desktop/preload.js
 * @param {string} platform process.platform
 */
function changeWindowOptions(parent, preload, platform) {
	/** @type {import('electron').BrowserWindowConstructorOptions} */
	const options = {
		...SIZE,
		parent,
		modal: true,
		show: true,
		title: 'Get another model',
		backgroundColor: '#111111',
		webPreferences: { preload, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: true, sandbox: true }
	};

	if (platform === 'darwin') {
		options.titleBarStyle = 'hidden';
		options.trafficLightPosition = { x: 14, y: 20 };
	}

	return options;
}

/**
 * Where the chat window goes for "Use this model": that model's own page, which asks the one question (Switch or Cancel) before anything changes.
 * Null for an id that is not a plain model id (nothing from the chooser reaches the address bar unchecked).
 */
function useModelUrl(uiUrl, id) {
	return typeof id === 'string' && SAFE_ID.test(id) ? `${uiUrl}/#/models/${encodeURIComponent(id)}?use=1` : null;
}

/** The hash route of that model's page with the question asked at once; null for an id that is not a plain model id. The chat window changes its hash: no reload, so a reply that is streaming is not cut off. */
const useModelHash = (id) => (typeof id === 'string' && SAFE_ID.test(id) ? `#/models/${encodeURIComponent(id)}?use=1` : null);

/** True for the key that closes the chooser. */
const closesChooser = (input) => input && input.type === 'keyDown' && input.key === 'Escape';

module.exports = { SAFE_ID, SIZE, changeWindowOptions, closesChooser, useModelHash, useModelUrl };
