// The live browser must not flash while a reply is being processed: the page stays on the chat window and is not
// re-attached or re-placed when only the chat text changes. Samples the window's child views every few ms while the
// chat page streams text and the panel's tab list refreshes.
import { electron } from './helpers/launch.mjs';
import { showBrowser } from './helpers/panel.mjs';
import { inApp, setViewport } from './helpers/window.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	// the REAL window is resized (page.setViewportSize only emulates a size, so the page would measure in 1440 px inside a narrower window and the desktop app would rightly hide it: the spec then tested a page nobody could see)
	await setViewport(app, page, 1440, 900);
	await page.evaluate(() => { location.hash = '#/home'; location.reload(); });
	await page.waitForTimeout(4000);
	if (await page.getByTestId('side-panel-toggle').count()) await page.getByTestId('side-panel-toggle').click();
	const panel = page.getByTestId('side-panel');
	await showBrowser(page);
	await page.waitForTimeout(1000);
	await panel.getByTestId('live-address').fill('example.com');
	await page.keyboard.press('Enter');
	await page.waitForTimeout(5000);
	// sample in the main process every 4ms: how often the docked page leaves the window or changes bounds
	await inApp(app, String.raw`
		const log = { samples: 0, missing: 0, boundsChanges: 0, blank: 0, shown: 0, last: '' };
		globalThis.__flick = log;
		globalThis.__flickTimer = setInterval(() => {
			const top = main.contentView.children[main.contentView.children.length - 1];
			// an empty PAGE on top of the one you were reading. The agent's pointer is a small (56px), transparent view above the page that is empty for a moment while it first loads: not a page.
			if (top && /^(about:blank)?$/.test(top.webContents.getURL()) && top.getBounds().width > 100) log.blank += 1;
			const v = main.contentView.children.find((c) => /example\.com/.test(c.webContents.getURL()));
			log.samples += 1;
			if (!v) return void (log.missing += 1);
			if (v.getVisible()) log.shown += 1;
			const b = JSON.stringify(v.getBounds());
			if (log.last && b !== log.last) log.boundsChanges += 1;
			log.last = b;
		}, 4);
	`);
	const before = await page.evaluate(() => window.desktop.browser.run('tabs'));
	// a reply streaming: the chat text grows and lays out again, many times a second, for 6 seconds
	await page.evaluate(() => new Promise((done) => {
		const host = document.createElement('div');
		host.setAttribute('data-testid', 'fake-stream');
		host.style.cssText = 'position:fixed;left:0;top:60px;width:30%;max-height:70vh;overflow:auto';
		document.body.appendChild(host);
		let n = 0;
		const t = setInterval(() => {
			host.appendChild(document.createTextNode(`word${n} `));
			if (n % 7 === 0) host.appendChild(document.createElement('p')).textContent = `paragraph ${n}`;
			host.scrollTop = host.scrollHeight;
			if (++n > 300) { clearInterval(t); done(true); }
		}, 20);
	}));
	const after = await page.evaluate(() => window.desktop.browser.run('tabs'));
	const streamLog = await app.evaluate(() => ({ ...globalThis.__flick }));
	// the model working in the browser while it answers: read, scroll, then open a page and close it again
	const steps = [];
	const step = async (name, action, args = {}) => {
		const b = await page.evaluate(() => window.desktop.browser.run('tabs'));
		const m0 = await app.evaluate(() => globalThis.__flick.blank);
		const r = await page.evaluate(([a, g]) => window.desktop.browser.run(a, g), [action, args]);
		await page.waitForTimeout(400);
		const a = await page.evaluate(() => window.desktop.browser.run('tabs'));
		const m1 = await app.evaluate(() => globalThis.__flick.blank);
		steps.push({ name, attaches: a.attaches - b.attaches, docks: a.docks - b.docks, missing: m1 - m0, ok: r.ok });
		return r;
	};
	await step('snapshot', 'snapshot', { tab: after.active });
	await step('scroll', 'scroll', { tab: after.active, direction: 'down' });
	await step('eval', 'eval', { tab: after.active, js: 'document.title' });
	const opened = await step('open another page', 'open', { url: 'https://example.org' });
	await page.waitForTimeout(1500);
	await step('close it', 'close', { tab: opened.tab });
	console.log('        model steps', JSON.stringify(steps));
	const log = await app.evaluate(() => { clearInterval(globalThis.__flickTimer); return globalThis.__flick; });
	console.log('        samples', JSON.stringify(log), 'docks', before.docks, '->', after.docks, 'attaches', before.attaches, '->', after.attaches);
	check('0: the page was SHOWN while it was sampled (this spec is about a page you can see)', streamLog.shown >= (streamLog.samples - streamLog.missing) * 0.95 && streamLog.shown > 0);
	check('1: the page never left the chat window while the text streamed', streamLog.missing === 0);
	check('2: it was not re-attached', after.attaches === before.attaches);
	check('3: it was not moved or resized', streamLog.boundsChanges === 0);
	const opens = steps.find((x) => x.name === 'open another page');
	check('6: a page the model opens swaps in once, loaded, and the page you had never goes missing before it', opens.attaches === 1 && opens.missing === 0);
	check('4: it was not re-placed again and again', after.docks - before.docks <= 1);
	for (const st of steps.filter((x) => x.name !== 'open another page' && x.name !== 'close it')) check(`5: ${st.name} by the model does not re-attach the page`, st.attaches === 0 && st.missing === 0);
} finally {
	await app.close();
}
process.exit(results.every(Boolean) ? 0 : 1);
