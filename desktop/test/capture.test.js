'use strict';
// Own-window picture (docs/plans/select-and-ask.md 3.9, S6): desktop/capture.js takes a picture of a region of MARGIN'S OWN main window and nothing else.
// It never imports desktopCapturer (so it cannot reach another window or the screen), refuses any sender but the main window's chat page, and clamps the
// region to the side panel the page reports and to the window itself. Plain objects stand in for Electron.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createCapture, clampRect, MAX_SIDE } = require('../capture');

const file = fs.readFileSync(path.resolve(__dirname, '../capture.js'), 'utf8');
// the code, not the comments that say what it must never do
const source = file.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
const main = fs.readFileSync(path.resolve(__dirname, '../main.js'), 'utf8');
const preload = fs.readFileSync(path.resolve(__dirname, '../preload.js'), 'utf8');

const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

function windowOf(content = [1000, 700], zoom = 1) {
	const calls = [];
	const webContents = { mainFrame: { id: 'main' }, getZoomFactor: () => zoom };

	webContents.capturePage = async (rect) => (calls.push(rect), { toPNG: () => PNG, getSize: () => ({ width: rect.width * 2, height: rect.height * 2 }) });

	return { calls, isDestroyed: () => false, getContentSize: () => content, webContents };
}

const fromMain = (win) => ({ sender: win.webContents, senderFrame: win.webContents.mainFrame });

test('it never imports desktopCapturer or touches the screen', () => {
	assert.ok(!/desktopCapturer/.test(source));
	assert.ok(!/require\('electron'\)/.test(source), 'no electron import at all: the window is handed in');
	assert.ok(!/\bscreen\b\s*\./.test(source));
	assert.ok(!/BrowserWindow\.getAllWindows|webContents\.getAllWebContents|getFocusedWindow/.test(source));
});

test('a sender that is not the main window gets nothing and the window is never asked', async () => {
	const win = windowOf();
	const capture = createCapture(() => win);
	const other = { sender: {}, senderFrame: {} };
	const frame = { sender: win.webContents, senderFrame: { id: 'a frame inside the page' } };

	for (const event of [other, frame, { sender: win.webContents }]) {
		const got = await capture.panel(event, { x: 10, y: 10, width: 200, height: 200 });

		assert.equal(got.ok, false);
	}

	assert.equal(win.calls.length, 0);
});

test('with no window at all it answers no', async () => {
	const win = windowOf();
	const got = await createCapture(() => null).panel(fromMain(win), { x: 0, y: 0, width: 100, height: 100 });

	assert.equal(got.ok, false);
});

test('the picture is of the region asked, as a PNG data address with its size', async () => {
	const win = windowOf();
	const got = await createCapture(() => win).panel(fromMain(win), { x: 600, y: 80, width: 300, height: 400 });

	assert.deepEqual(win.calls, [{ x: 600, y: 80, width: 300, height: 400 }]);
	assert.equal(got.ok, true);
	assert.equal(got.url, `data:image/png;base64,${PNG.toString('base64')}`);
	assert.deepEqual([got.width, got.height], [600, 800]);
});

test('the region is cut back to the side panel the page reports', async () => {
	const win = windowOf();
	const got = await createCapture(() => win).panel(fromMain(win), { x: 500, y: 0, width: 500, height: 700, within: { x: 640, y: 40, width: 360, height: 600 } });

	assert.equal(got.ok, true);
	assert.deepEqual(win.calls, [{ x: 640, y: 40, width: 360, height: 600 }]);
});

test('and to the window itself, even when the page claims a bigger panel', async () => {
	const win = windowOf([1000, 700]);

	await createCapture(() => win).panel(fromMain(win), { x: 900, y: 600, width: 500, height: 500, within: { x: 0, y: 0, width: 5000, height: 5000 } });

	assert.deepEqual(win.calls, [{ x: 900, y: 600, width: 100, height: 100 }]);
});

test('a region with nothing inside the panel, a tiny one and garbage are refused without a capture', async () => {
	const win = windowOf();
	const capture = createCapture(() => win);

	for (const args of [{ x: 0, y: 0, width: 100, height: 100, within: { x: 500, y: 500, width: 100, height: 100 } }, { x: 0, y: 0, width: 3, height: 300 }, { x: 'a', y: 0, width: 100, height: 100 }, null, undefined, { x: 0, y: 0, width: NaN, height: 10 }, { x: 0, y: 0, width: Infinity, height: 10 }]) {
		assert.equal((await capture.panel(fromMain(win), args)).ok, false);
	}

	assert.equal(win.calls.length, 0);
});

test('clampRect rounds to whole pixels and caps a side', () => {
	assert.deepEqual(clampRect({ x: 10.4, y: 20.6, width: 99.5, height: 50.2 }, undefined, [1000, 700]), { x: 10, y: 21, width: 100, height: 50 });
	assert.ok(MAX_SIDE <= 4096);
	assert.equal(clampRect({ x: 0, y: 0, width: 99999, height: 100 }, undefined, [99999, 99999]).width, MAX_SIDE);
});

test('a failed capture is an answer, not a thrown error', async () => {
	const win = windowOf();

	win.webContents.capturePage = async () => {
		throw new Error('window gone');
	};

	assert.equal((await createCapture(() => win).panel(fromMain(win), { x: 0, y: 0, width: 100, height: 100 })).ok, false);
});

test('main.js answers it only for the chat page, and the preload gives the page one call', () => {
	assert.match(main, /ipcMain\.handle\('desktop:capture-panel', \(event, args\) => \(fromChat\(event\) \? capture\.panel\(event, args\) : \{ ok: false/);
	assert.match(preload, /capture: \{ panel: \(rect\) => ipcRenderer\.invoke\('desktop:capture-panel', rect\) \}/);
});

// the page measures in CSS pixels; capturePage and getContentSize count the window's own pixels, which are zoom times bigger (View > Zoom In)
test('at a page zoom the CSS region is turned into window pixels, so the picture is of the same place', async () => {
	const win = windowOf([1000, 700], 1.5);
	const got = await createCapture(() => win).panel(fromMain(win), { x: 400, y: 40, width: 200, height: 300, within: { x: 400, y: 20, width: 260, height: 440 } });

	assert.equal(got.ok, true);
	assert.deepEqual(win.calls, [{ x: 600, y: 60, width: 300, height: 450 }]);
});

test('below 100 percent the region grows to window pixels and is still cut to the window', async () => {
	const win = windowOf([1000, 700], 0.8);

	await createCapture(() => win).panel(fromMain(win), { x: 1000, y: 400, width: 400, height: 400 });

	assert.deepEqual(win.calls, [{ x: 800, y: 320, width: 200, height: 320 }]);
});

test('a zoom that is not a number is taken as 100 percent', async () => {
	const win = windowOf([1000, 700], Number.NaN);

	await createCapture(() => win).panel(fromMain(win), { x: 10, y: 10, width: 100, height: 100 });

	assert.deepEqual(win.calls, [{ x: 10, y: 10, width: 100, height: 100 }]);
});

test('only one capture is in flight for a window: a second asked at once is refused', async () => {
	const win = windowOf();
	let release;

	win.webContents.capturePage = (rect) => new Promise((done) => { release = () => done({ toPNG: () => PNG, getSize: () => ({ width: rect.width, height: rect.height }) }); });

	const capture = createCapture(() => win);
	const first = capture.panel(fromMain(win), { x: 0, y: 0, width: 100, height: 100 });
	const second = await capture.panel(fromMain(win), { x: 0, y: 0, width: 100, height: 100 });

	assert.equal(second.ok, false);
	release();
	assert.equal((await first).ok, true);

	// and once it is done the next one is answered
	const third = capture.panel(fromMain(win), { x: 0, y: 0, width: 100, height: 100 });

	release();
	assert.equal((await third).ok, true);
});

test('a zoom or a resize while the picture is being taken drops it, so it is never of another place than was measured (C-365)', async () => {
	const win = windowOf([1000, 700], 1);
	const real = win.webContents.capturePage;

	win.webContents.capturePage = async (rect) => {
		const out = await real(rect);

		win.webContents.getZoomFactor = () => 1.5; // View > Zoom In while the picture was being made

		return out;
	};

	const capture = createCapture(() => win);
	const got = await capture.panel(fromMain(win), { x: 10, y: 10, width: 200, height: 200 });

	assert.equal(got.ok, false);
	assert.ok(!('url' in got), 'no picture is given');

	const steady = windowOf([1000, 700], 1.5);

	assert.equal((await createCapture(() => steady).panel(fromMain(steady), { x: 10, y: 10, width: 200, height: 200 })).ok, true);

	const resized = windowOf([1000, 700], 1);
	const realCapture = resized.webContents.capturePage;
	let size = [1000, 700];

	resized.getContentSize = () => size;
	resized.webContents.capturePage = async (rect) => {
		const out = await realCapture(rect);

		size = [900, 700];

		return out;
	};
	assert.equal((await createCapture(() => resized).panel(fromMain(resized), { x: 10, y: 10, width: 200, height: 200 })).ok, false);
});
