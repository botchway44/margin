'use strict';
// Ask About Selection: the Edit-menu item, its accelerator, and the one bridge the page listens on (source checks; the real menu is clicked in ask-text.mjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const main = fs.readFileSync(path.resolve(__dirname, '../main.js'), 'utf8');
const preload = fs.readFileSync(path.resolve(__dirname, '../preload.js'), 'utf8');

test('the Edit menu has Ask About Selection with Cmd/Ctrl+Shift+A', () => {
	assert.match(main, /label: 'Ask About Selection'/);
	assert.match(main, /accelerator: 'CmdOrCtrl\+Shift\+A'/);
});

test('the menu click tells only the chat window', () => {
	assert.match(main, /win\.webContents\.send\('ask:shortcut'\)/);
	assert.ok(!/BrowserWindow\.getAllWindows\(\)[^;]*ask:shortcut/.test(main));
});

test('the preload exposes onAskShortcut and nothing carries the selection through it', () => {
	assert.match(preload, /onAskShortcut: \(callback\) => ipcRenderer\.on\('ask:shortcut', \(\) => callback\(\)\)/);
});
