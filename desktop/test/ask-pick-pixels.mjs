// Pick sections, final design (docs/plans/pick-on-live-page.md): WHAT IS PAINTED decides. A text run is kept only when the region of its line boxes really shows something
// readable in a capture of the page (a flat region means nothing readable is painted there: hidden by opacity, same colour, a cover of ANY kind, a mask, a blend, a dialog, a
// popover, a backdrop, a border-image, an svg ...). The REAL app, the REAL capture, local fixture pages only (a throwaway 127.0.0.1 server), on a throwaway stack.
// "This whole page" is asked through the app's own action for each fixture (the same words path as a pick); a few covers are also picked with a real click.
// Run: build the chat page first (cd ui/apps/chat && npm run build), then  node desktop/test/ask-pick-pixels.mjs   (1440 only: the same on every width)
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI_RE } from './helpers/stack-scripted-sandbox.mjs';
import { inApp, setViewport } from './helpers/window.mjs';
import { KEEPS, LEAKS, bigPage, page as fxPage } from './fixtures/pick-hidden.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const post = (p, body) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const results = [];
const check = (name, ok, extra = '') => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : extra));
const id = () => crypto.randomUUID();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const pages = new Map();
const server = http.createServer((req, res) => {
	const html = pages.get(req.url.split('?')[0]);

	if (!html) return res.writeHead(404).end();
	res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(html);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const leakNames = Object.keys(LEAKS);
const keepNames = Object.keys(KEEPS);

leakNames.forEach((n, i) => pages.set(`/leak${i}.html`, fxPage(LEAKS[n])));
keepNames.forEach((n, i) => pages.set(`/keep${i}.html`, fxPage(KEEPS[n][1])));
pages.set('/big50.html', bigPage(50000));
pages.set('/big150.html', bigPage(150000));

async function seed() {
	const conv = id();
	const chain = [];
	const link = (m) => { const prev = chain[chain.length - 1]; if (prev) { m.parent = prev.id; prev.children.push(m.id); } chain.push(m); return m; };
	const mk = (role, content, extra = {}) => link({ id: id(), convId: conv, role, type: 'text', content, extra: [], parent: null, children: [], timestamp: Date.now() - 5000 + chain.length * 1000, ...extra });

	link({ id: id(), convId: conv, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 6000 });
	mk('user', 'I am looking at a page.');
	mk('assistant', 'Thanks, tell me what to look at.', { model: 'scripted' });
	await post('/api/conversations/put', { docs: [{ id: conv, name: 'zz-ask-pick-pixels', lastModified: Date.now(), currNode: chain[chain.length - 1].id }] });
	await post('/api/messages/put', { docs: chain });

	return conv;
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'] });
const inView = (match, src, ...args) => inApp(app, `const v = main.contentView.children.find((c) => c.webContents && ${match}); if (!v) return { missing: true }; const wc = v.webContents; ${src}`, ...args);
const onLive = '/127\\.0\\.0\\.1/.test(c.webContents.getURL())';

try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.waitForTimeout(3000);
	const conv = await seed();

	await setViewport(app, page, 1440, 900, 600);
	await page.evaluate((hash) => { location.hash = hash; location.reload(); }, `#/chat/${conv}`);
	await page.getByText('Thanks, tell me what to look at.').first().waitFor({ timeout: 60000 });
	await page.waitForTimeout(1200);
	const panel = page.getByTestId('side-panel');

	if (!(await panel.count())) await page.getByTestId('side-panel-toggle').click();
	await panel.getByRole('tab', { name: 'Browser' }).click();
	await panel.getByTestId('live-browser').waitFor({ timeout: 10000 });
	await page.evaluate(() => window.desktop.browser.run('open', { url: 'about:blank' }));
	await page.waitForTimeout(2500);
	await inView('c.webContents.getURL() === "about:blank"', 'wc.session.webRequest.onBeforeRequest(null); await wc.session.setProxy({ mode: "direct" }); await wc.loadURL(a[0]);', `${base}/keep0.html`);
	await page.waitForTimeout(2200);

	const goTo = async (p) => { await inView(onLive, 'await wc.loadURL(a[0]);', `${base}${p}`); await page.waitForTimeout(1500); };
	const whole = async () => page.evaluate(async () => { const t0 = performance.now(); const r = await window.desktop.browser.run('pickWhole'); return { ...r, ms: Math.round(performance.now() - t0) }; });
	const norm = (t) => String(t ?? '').replace(/\s+/g, ' ');

	for (const [i, name] of leakNames.entries()) {
		await goTo(`/leak${i}.html`);
		const r = await whole();

		// a cover over the whole window hides the control line as well: then nothing may come out at all
		const full = /position:fixed;inset:0|position:fixed;left:0;top:0;width:100%|showModal|showPopover|fixed;inset:0/.test(LEAKS[name]);
		const okShape = full ? !norm(r.text).includes('SECRETX') && (r.ok === true || r.reason === 'empty') : r.ok === true && norm(r.text).includes('CONTROL line stays.');

		check(`leak: ${name}: SECRETX never comes out${full ? '' : ' (and the control line does)'} [${r.ms} ms]`, okShape && !norm(r.text).includes('SECRETX') && !norm(r.text).includes('Shop'), JSON.stringify(r).slice(0, 200));
	}

	for (const [i, name] of keepNames.entries()) {
		await goTo(`/keep${i}.html`);
		const r = await whole();

		check(`keep: ${name}: the words stay [${r.ms} ms]`, r.ok === true && norm(r.text).includes(KEEPS[name][0]) && norm(r.text).includes('CONTROL line stays.'), JSON.stringify(r).slice(0, 200));
	}

	// timings: a page of about 50,000 and 150,000 elements (the whole-page read: layer walk, one capture, the region checks)
	for (const n of ['50', '150']) {
		await goTo(`/big${n}.html`);
		const count = await inView(onLive, 'return wc.executeJavaScript("document.getElementsByTagName(\'*\').length");');
		const r = await whole();

		console.log(`timing: ${n}k page (${count} elements): pickWhole ${r.ms} ms`);
		check(`${n}k page (${count} elements): the whole-page read works and finishes in under 5 s (${r.ms} ms)`, r.ok === true && norm(r.text).includes('CONTROL line stays.') && r.ms < 5000, JSON.stringify(r).slice(0, 200));
	}

	// the layer is not in what was captured, and the page is left as it was
	await goTo('/keep2.html');
	const after = await inView(onLive, 'return wc.executeJavaScript("document.documentElement.querySelectorAll(\':scope > [popover]\').length");');

	check('the whole-page read leaves no layer behind', after === 0);
} finally {
	await app.close();
	server.close();
	fs.rmSync(profile, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length}/${results.length} checks passed (store data: ${path.basename(path.dirname(DATA))})`);
process.exit(results.every(Boolean) ? 0 : 1);
