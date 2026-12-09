'use strict';
// C-126: every real-app spec reaches the app and its windows ONLY through the shared helpers, so it runs off screen and finds
// its window the same way everywhere. Static checks over test/*.mjs and test/support/*.mjs; cheap, runs with `npm test`.
//   - launch:  helpers/launch.mjs (off screen, throwaway data dir, live-data guard); never playwright's _electron
//   - windows: helpers/window.mjs (mainWindow / inApp / setViewport / windowCounts); never BrowserWindow.getAllWindows(),
//              which is EMPTY under MARGIN_TEST_OFFSCREEN (the windows are QuietWindow subclasses)
//   - cleanup: no pkill / killall (children are stopped by PID)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SUPPORT = path.join(__dirname, 'support');
const files = [...fs.readdirSync(__dirname).filter((f) => f.endsWith('.mjs')).map((f) => path.join(__dirname, f)), ...fs.readdirSync(SUPPORT).filter((f) => f.endsWith('.mjs')).map((f) => path.join(SUPPORT, f))];
const code = (f) => fs.readFileSync(f, 'utf8').replace(/^\s*\/\/.*$/gm, '');
const offenders = (re) => files.filter((f) => re.test(code(f))).map((f) => path.relative(__dirname, f));

test('the spec set is really being scanned', () => {
	assert.ok(files.length > 50);
});

test('no spec uses BrowserWindow.getAllWindows() (empty off screen): use helpers/window.mjs', () => {
	assert.deepEqual(offenders(/getAllWindows\s*\(/), []);
});

test('no spec finds a window by hand (getAllWebContents / fromWebContents / browserWindow): use helpers/window.mjs', () => {
	assert.deepEqual(offenders(/getAllWebContents|fromWebContents|\.browserWindow\(/), []);
});

test('no spec resizes a window by hand: one helper, setViewport', () => {
	assert.deepEqual(offenders(/setMinimumSize|setContentSize|\.setSize\(/), []);
});

test('no spec uses a bare require( inside an app.evaluate / inApp snippet (not defined in the main process: it opens a native error dialog)', () => {
	// a require( inside a template string or quoted snippet; process.getBuiltinModule('node:fs') is the way
	assert.deepEqual(offenders(/(?:inApp|mainWin|mainWindow\([^)]*\)|\.evaluate)\s*\(\s*[^;]*?(?:String\.raw)?[`'"][^`]*?\brequire\s*\(/s), []);
});

test('the quiet launch mode never lets a native error dialog open', () => {
	const mode = fs.readFileSync(path.join(__dirname, '..', 'test-mode.js'), 'utf8');

	assert.match(mode, /dialog\.showErrorBox\s*=/);
	assert.match(mode, /process\.on\('uncaughtException'/);
});

test('no spec launches Electron without the shared launcher', () => {
	const raw = files.filter((f) => /\.launch\(|executablePath|_electron|playwright-core/.test(code(f)) && !/helpers\/launch\.mjs/.test(code(f))).map((f) => path.relative(__dirname, f));

	assert.deepEqual(raw, []);
	assert.deepEqual(offenders(/_electron|from 'playwright-core'/), []);
});

test('no spec sets the off-screen switch itself (the launcher owns it)', () => {
	assert.deepEqual(offenders(/MARGIN_TEST_OFFSCREEN/), []);
});

test('no spec kills processes by name (pkill / killall): stop children by PID', () => {
	assert.deepEqual(offenders(/\bpkill\b|\bkillall\b/), []);
});

test('the helper finds the main window through its web contents and never through getAllWindows', () => {
	const src = fs.readFileSync(path.join(__dirname, 'helpers', 'window.mjs'), 'utf8').replace(/^\s*\/\/.*$/gm, '');

	assert.ok(/getAllWebContents/.test(src) && /fromWebContents/.test(src));
	assert.ok(!/getAllWindows\s*\(/.test(src));
});
