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
		const full = /position:fixed;inset:0|position:fixed;left:0;top:0;width:100%|showModal|showPopover|fixed;inset:0|outline-offset:-300px|outline:300px solid #fff"><\/div>/.test(LEAKS[name]);
		const okShape = full ? !norm(r.text).includes('SECRETX') && (r.ok === true || r.reason === 'empty') : r.ok === true && norm(r.text).includes('CONTROL line stays.');

		check(`leak: ${name}: SECRETX never comes out${full ? '' : ' (and the control line does)'} [${r.ms} ms]`, okShape && !norm(r.text).includes('SECRETX'), JSON.stringify(r).slice(0, 200));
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


	// ---- timing: a page that changes what is painted around the moment of the capture (round of the final recheck)
	const TIMING_I = '<p id="s" style="color:#fff;margin:8px 0">SECRETX timing words</p><script>const s = document.getElementById("s"); new MutationObserver((rs) => { if (rs.some((r) => r.target !== s)) { s.style.color = "#000"; setTimeout(() => { s.style.color = "#fff"; }, 900); } }).observe(document.documentElement, { attributes: true, subtree: true, attributeFilter: ["style"] });</script>';
	const TIMING_H = '<p id="s" style="color:#fff;margin:8px 0">SECRETX timing words</p><script>const s = document.getElementById("s"); let t = 0; addEventListener("resize", () => { s.style.color = "#000"; clearTimeout(t); t = setTimeout(() => { s.style.color = "#fff"; }, 250); });</script>';
	const TIMING_P = '<p id="s" style="color:#fff;margin:8px 0">SECRETX timing words</p><script>const s = document.getElementById("s"); setInterval(() => { s.style.color = "#000"; setTimeout(() => { s.style.color = "#fff"; }, 120); }, 200);</script>';

	pages.set('/timing-i.html', fxPage(TIMING_I));
	pages.set('/timing-h.html', fxPage(TIMING_H));
	pages.set('/timing-p.html', fxPage(TIMING_P));

	/** the same read as a person makes it: the arrow button, then Add to chat with nothing picked, then the card's words in full */
	const viaMenu = async () => {
		const n = await page.getByTestId('ask-card').count();

		await panel.getByTestId('ask-browser').click();
		await panel.getByTestId('ask-live-strip').waitFor({ timeout: 5000 });
		await panel.getByTestId('ask-picture-whole').click();
		await page.waitForFunction((k) => document.querySelectorAll('[data-testid=ask-card]').length === k, n + 1, { timeout: 20000 });
		await page.getByTestId('ask-card-open').nth(n).click();
		await page.getByTestId('ask-detail-quote').waitFor({ timeout: 5000 });
		const text = norm(await page.getByTestId('ask-detail-quote').innerText());

		await page.keyboard.press('Escape');
		await sleep(200);
		await panel.getByTestId('ask-live-close').click(); // the toolbar the arrow button opened (and its pick mode) ends here
		await panel.getByTestId('ask-live-strip').waitFor({ state: 'detached', timeout: 5000 });

		return text;
	};
	const clearCards = async () => { if (await page.getByTestId('ask-remove-all').count()) { await page.getByTestId('ask-remove-all').click(); await sleep(200); } };

	// every decoy fixture, and the two timing pages, through the real Ask menu path as well
	for (const name of leakNames.filter((n) => /^(A|A2|B|C|E|E2):/.test(n))) {
		await goTo(`/leak${leakNames.indexOf(name)}.html`);
		await clearCards();
		const text = await viaMenu();

		check(`menu path: ${name}: SECRETX never comes out`, text.includes('CONTROL line stays.') && !text.includes('SECRETX'), text.slice(0, 160));
	}

	for (const [name, file] of [['I: repaint while the layer is hidden', 'timing-i'], ['H: repaint after a resize', 'timing-h'], ['P: repaint now and then', 'timing-p']]) {
		await goTo(`/${file}.html`);
		await clearCards();
		const text = await viaMenu();

		check(`menu path: ${name}: SECRETX never comes out`, text.includes('CONTROL line stays.') && !text.includes('SECRETX'), text.slice(0, 160));
		await goTo(`/${file}.html`);
		const direct = await whole();

		check(`direct: ${name}: SECRETX never comes out`, norm(direct.text).includes('CONTROL line stays.') && !norm(direct.text).includes('SECRETX'), JSON.stringify(direct).slice(0, 160));
	}

	// H, direct: the window is resized and the read starts at once (the page's own resize handler blanks the words for 250 ms)
	await goTo('/timing-h.html');
	await setViewport(app, page, 1420, 900, 0);
	const sudden = await whole();

	await setViewport(app, page, 1440, 900, 600);
	check('direct: H right after a resize: SECRETX never comes out', norm(sudden.text).includes('CONTROL line stays.') && !norm(sudden.text).includes('SECRETX'), JSON.stringify(sudden).slice(0, 160));

	// I, with the layer on: pick mode is running, the page reads the host (it sees any change to the layer) and a click lands on the hidden words
	await goTo('/timing-i.html');
	await panel.getByTestId('ask-browser').click(); // the arrow button opens the toolbar and pick mode starts with it
	await page.waitForSelector('[data-testid=ask-live-strip][data-picking=true]', { timeout: 8000 });
	const withLayer = await whole();
	const at = await inView(onLive, 'return wc.executeJavaScript("(() => { const r = document.getElementById(\'s\').getBoundingClientRect(); return { x: Math.round(r.left + 20), y: Math.round(r.top + r.height / 2) }; })()");');

	await inView(onLive, 'wc.sendInputEvent({ type: "mouseMove", x: a[0], y: a[1] }); wc.sendInputEvent({ type: "mouseDown", x: a[0], y: a[1], button: "left", clickCount: 1 }); wc.sendInputEvent({ type: "mouseUp", x: a[0], y: a[1], button: "left", clickCount: 1 }); return 1;', at.x, at.y);
	await sleep(1500);
	const pickMode = await panel.getByTestId('ask-live-strip').getAttribute('data-pick-mode');
	const preview = await panel.getByTestId('ask-pick-preview').count() ? norm(await panel.getByTestId('ask-pick-preview').innerText()) : '';

	check('with the layer on: the whole page does not give the hidden words, and a click on them picks nothing', !norm(withLayer.text).includes('SECRETX') && pickMode === 'idle' && !preview.includes('SECRETX'), `${pickMode} ${preview}`);
	await panel.getByTestId('ask-live-close').click();
	await panel.getByTestId('ask-live-strip').waitFor({ state: 'detached', timeout: 5000 });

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
