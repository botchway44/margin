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

test('the menu click asks the browser controller first (a focused live page swallows keys), and only the chat window is ever told', () => {
	assert.match(main, /label: 'Ask About Selection'[^\n]*agentBrowser\.menu\.askSelection\(\)/);
	assert.match(main, /onAskShortcut: \(\) => win && !win\.isDestroyed\(\) && win\.webContents\.send\('ask:shortcut'\)/);
	assert.match(main, /onAskWords: \(payload\) => win && !win\.isDestroyed\(\) && win\.webContents\.send\('ask:words', payload\)/);
	assert.ok(!/BrowserWindow\.getAllWindows\(\)[^;]*ask:(shortcut|words)/.test(main));
});

test('the controller has three one-line routes to ask.js', () => {
	const controller = fs.readFileSync(path.resolve(__dirname, '../browser/controller.js'), 'utf8');

	assert.match(controller, /require\('\.\/ask'\)/);
	assert.match(controller, /action === 'askSelection'\) return ask\.askSelection\(args\)/);
	assert.match(controller, /askSelection: \(\) => ask\.shortcut\(\)/);
	assert.match(controller, /ask\.readSelection\(wc, params\.selectionText\)/);
	assert.match(controller, /ask\.menuWords\(wc, params, picked\)/);
	// pins ('Pin Selected Words') take the same one read (a selection in a password field is the placeholder, C-362), never straight from pinWordsOf
	assert.match(controller, /ask\.pinWords\(wc, picked\)/);
	assert.doesNotMatch(controller, /pinWordsOf\(params\.selectionText/);
	// the words under an area can be asked for up to the quote cap (the page script clips it at 4,000)
	assert.match(controller, /max: n\(args\.max\) \|\| undefined/);
});

test('the preload exposes onAskShortcut and nothing carries the selection through it', () => {
	assert.match(preload, /onAskShortcut: \(callback\) => ipcRenderer\.on\('ask:shortcut', \(\) => callback\(\)\)/);
});

test('the preload exposes onAskWords for the chat page only, as onPinWords is', () => {
	assert.match(preload, /onAskWords: \(callback\) => ipcRenderer\.on\('ask:words', \(_event, words\) => callback\(words\)\)/);
});

test('review of #740: the capture takes the tab own address, refuses a moved page, and caps the picture width (source checks; ask.test.js runs the rules)', () => {
	const controller = fs.readFileSync(path.resolve(__dirname, '../browser/controller.js'), 'utf8');

	assert.match(controller, /const who = tabIdentity\(wc\)/);
	assert.match(controller, /title: who\.title, url: who\.url/);
	assert.ok(!/url: here\.url|title: here\.title/.test(controller), 'the page answers its own address and title');
	assert.match(controller, /ask\.changed\(wc, frozenMark\.mark\)/);
	assert.match(controller, /wholePageClip\(probe\)/);
	assert.match(controller, /ask\.track\(wc\)/);
});

test('round 2: the ask routes of the controller run the page script in the isolated world (askScript), never executeJavaScript', () => {
	const src = fs.readFileSync(path.resolve(__dirname, '../browser/controller.js'), 'utf8');

	assert.match(src, /const askScript = createAskScript\(PAGE_SCRIPT\)/);
	assert.match(src, /await askScript\(wc, 'probe'\)/);
	assert.match(src, /await askScript\(wc, 'context', \{ origin: 'viewport'/);
	assert.match(src, /await askScript\(wc, 'context', \{ origin: args\.origin/);
	assert.match(src, /script: askScript \}\)/);
	assert.doesNotMatch(src, /await script\(wc, 'probe'\)|await script\(wc, 'context'/);
});
