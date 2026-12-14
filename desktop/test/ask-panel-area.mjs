// Select and ask, slice S6 (docs/plans/select-and-ask.md 3.9): Area and Draw on a text file, a Word file and a log, over a picture of Margin's OWN panel.
// REAL Electron app on a THROWAWAY stack (helpers/stack-scripted-sandbox.mjs: its own store, data folder, ports, a scripted model; never :8123 / :8124 / ~/.margin).
// Build the page first (cd ui/apps/chat && npm run build). At 1440, 1024 and 768 the flow runs; at 390 (a phone has no side panel) the tools are not there and a card added at 1440 still shows.
// It asserts STATE: the still is exactly the panel region and is made of the panel's own pixels (compared with a screenshot of the same region), an area card
// carries a picture under the caps AND the words under the box (lines 4-5), a drawing leaves its strokes on the still, Select gives the page back (scroll works, no layer),
// the still is dropped when the panel changes size, no horizontal overflow, 44px tools on touch widths, and the window's own capture bridge refuses what it must.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI_RE } from './helpers/stack-scripted-sandbox.mjs';
import { mainWindow, setViewport } from './helpers/window.mjs';
import { letter } from './helpers/docx.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const post = (p, body) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const results = [];
const check = (name, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', name));
const id = () => crypto.randomUUID();
const SHOTS = process.env.ASK_SHOTS || os.tmpdir();
const WORK = path.join(DATA, 'sandbox', 'work');
const NAME = 'plan.md';
const LINES = Array.from({ length: 60 }, (_, i) => (i === 3 ? 'Rent: 1,240.00 per month' : i === 4 ? 'Utilities: 310.50 per month' : `Line ${i + 1} of the plan, with some words in it.`));

fs.mkdirSync(WORK, { recursive: true });
fs.writeFileSync(path.join(WORK, NAME), LINES.join('\n'));
fs.writeFileSync(path.join(WORK, 'plan.docx'), letter());

async function seed(label) {
	const conv = id();
	const chain = [];
	const link = (m) => { const prev = chain[chain.length - 1]; if (prev) { m.parent = prev.id; prev.children.push(m.id); } chain.push(m); return m; };
	const mk = (role, content, extra = {}) => link({ id: id(), convId: conv, role, type: 'text', content, extra: [], parent: null, children: [], timestamp: Date.now() - 5000 + chain.length * 1000, ...extra });

	link({ id: id(), convId: conv, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 6000 });
	mk('user', 'I wrote a plan, can you check it?');
	mk('assistant', 'Yes, I put it in plan.md.', { model: 'scripted' });
	await post('/api/conversations/put', { docs: [{ id: conv, name: `zz-ask-panel-${label}`, lastModified: Date.now(), currNode: chain[chain.length - 1].id }] });
	await post('/api/messages/put', { docs: chain });

	return conv;
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'] });

try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.waitForTimeout(3000);

	// the Area / Text tool: at the narrowest step it lives in the More menu
	const tool = async (id) => {
		if (!(await page.getByTestId(id).count())) await page.getByTestId('ask-more').click();
		await page.getByTestId(id).click();
	};
	const mode = () => page.getByTestId('ask-stage').getAttribute('data-mode');
	const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	const panel = page.getByTestId('side-panel');
	const region = () => page.getByTestId('ask-panel-region');
	const line = (n) => page.getByTestId('asktext-view').locator(`[data-line="${n}"]`);
	const waitCards = (n) => page.waitForFunction((k) => document.querySelectorAll('[data-testid=ask-card]').length === k, n, { timeout: 8000 });
	const drag = async (a, b) => { await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 }); await page.mouse.move(b.x, b.y, { steps: 4 }); await page.mouse.up(); };
	const openFile = async (name, readyId) => {
		if (!(await page.getByTestId('side-panel').count())) await page.getByTestId('side-panel-toggle').click();
		await panel.getByRole('tab', { name: 'Files' }).click();
		await panel.getByTestId('side-file').filter({ hasText: name }).first().click();
		await page.getByTestId(readyId).waitFor({ timeout: 10000 });
		await page.waitForTimeout(500);
	};
	const goChat = async (width, height, label) => {
		const conv = await seed(label);

		await setViewport(app, page, width, height, 600);
		await page.evaluate((hash) => { location.hash = hash; location.reload(); }, `#/chat/${conv}`);
		await page.getByText('Yes, I put it in plan.md.').first().waitFor({ timeout: 60000 });
		await page.waitForTimeout(1200);

		return conv;
	};
	// the picture's size, and how different it is from a screenshot of the same region (mean difference of each colour, 0..255, on a 64 x 64 copy)
	const compare = async (url, clip) => {
		const shot = (await page.screenshot({ clip })).toString('base64');

		return page.evaluate(async ([a, b]) => {
			const load = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
			const small = (img) => { const c = document.createElement('canvas'); c.width = 64; c.height = 64; const x = c.getContext('2d'); x.drawImage(img, 0, 0, 64, 64); return x.getImageData(0, 0, 64, 64).data; };
			const [one, two] = [small(await load(a)), small(await load(`data:image/png;base64,${b}`))];
			let sum = 0;
			for (let i = 0; i < one.length; i++) if (i % 4 !== 3) sum += Math.abs(one[i] - two[i]);

			return sum / (one.length * 0.75);
		}, [url, shot]);
	};
	// the same, for two pictures already in hand (a screenshot of the page is not zoom aware, so under a page zoom the ground truth is the window's own capture, asked for here by the spec with the zoom applied by the spec)
	const compareUrls = (a, b) => page.evaluate(async ([x, y]) => {
		const load = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
		const small = (img) => { const c = document.createElement('canvas'); c.width = 64; c.height = 64; c.getContext('2d').drawImage(img, 0, 0, 64, 64); return c.getContext('2d').getImageData(0, 0, 64, 64).data; };
		const [one, two] = [small(await load(x)), small(await load(y))];
		let sum = 0;
		for (let i = 0; i < one.length; i++) if (i % 4 !== 3) sum += Math.abs(one[i] - two[i]);

		return sum / (one.length * 0.75);
	}, [a, b]);
	const pngSize = (url) => { const b = Buffer.from(url.split(',')[1], 'base64'); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), bytes: b.length }; };

	for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024]].filter(([w]) => !process.env.ASK_ONLY || process.env.ASK_ONLY.split(',').includes(String(w)))) {
		await goChat(width, height, String(width));
		await openFile(NAME, 'asktext-view');
		const touch = width < 1000;

		check(`${width}: the pill has Select and Area only (the drawing tools come with the still), no row of labelled tools, and there is no "Ask about this picture" over words`, (await page.getByTestId('ask-tool-area').count()) === 1 && (await page.getByTestId('ask-tool-select').count()) === 1 && (await page.getByTestId('ask-tool-draw').count()) === 0 && (await page.getByTestId('ask-picture-tools').count()) === 0 && (await page.getByTestId('ask-picture-whole').count()) === 0 && (await page.getByTestId('ask-file').count()) === 1);
		if (touch) check(`${width}: every tool is at least 44px tall`, (await page.getByTestId('ask-pill').locator('button').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))).every((h) => h >= 43.5));
		check(`${width}: with Select there is no still over the words`, (await page.getByTestId('ask-panel-still').count()) === 0);

		// ---- Area: a still of exactly the region, made of the panel's own pixels
		await tool('ask-tool-area');
		await page.getByTestId('ask-panel-still').waitFor({ timeout: 8000 });
		// the toolbar keeps its final shape from here on (the drawing buttons hold their place), so the region is the size the still was taken at
		const live = await region().boundingBox();
		const still = await page.getByTestId('ask-panel-still').boundingBox();
		const natural = await page.getByTestId('ask-panel-img').evaluate((i) => ({ w: i.naturalWidth, h: i.naturalHeight, src: i.src }));
		check(`${width}: the still covers exactly the words (${Math.round(still.width)} x ${Math.round(still.height)} on ${Math.round(live.width)} x ${Math.round(live.height)})`, Math.abs(still.x - live.x) <= 1 && Math.abs(still.y - live.y) <= 1 && Math.abs(still.width - live.width) <= 1 && Math.abs(still.height - live.height) <= 1);
		check(`${width}: its picture is the region's own size in the window's pixels (${natural.w} x ${natural.h})`, natural.w >= live.width - 1 && natural.h >= live.height - 1 && natural.w <= live.width * 4 && natural.h <= live.height * 4 && Math.abs(natural.w / natural.h - live.width / live.height) < 0.03);
		// the words under the still, looked at with the still hidden for an instant
		await page.getByTestId('ask-panel-still').evaluate((el) => { el.style.visibility = 'hidden'; });
		await page.getByTestId('ask-pill-dock').evaluate((el) => { el.style.visibility = 'hidden'; });
		const diff = await compare(natural.src, { x: live.x, y: live.y, width: live.width, height: live.height });
		// a control that must NOT match: the same picture against a region 3 lines lower (a picture of another place would be no worse than this)
		const other = await compare(natural.src, { x: live.x, y: live.y + 60, width: live.width, height: live.height - 60 });
		await page.getByTestId('ask-panel-still').evaluate((el) => { el.style.visibility = ''; });
		await page.getByTestId('ask-pill-dock').evaluate((el) => { el.style.visibility = ''; });
		check(`${width}: it is what the panel shows (mean difference from a screenshot of the region ${diff.toFixed(1)} of 255; against a region 60px lower ${other.toFixed(1)})`, diff < 25 && diff < other * 0.6);
		check(`${width}: no caption row over the still; the pill now offers the drawing tools and Done`, (await page.getByTestId('ask-panel-hint').count()) === 0 && (await page.getByTestId('ask-tool-draw').count()) === 1 && (await page.getByTestId('ask-done').count()) === 1);
		check(`${width}: Area is pressed and takes the touch only now`, (await mode()) === 'area' && (await page.getByTestId('ask-layer').evaluate((el) => getComputedStyle(el).touchAction)) === 'none');

		const a = await line(3).boundingBox();
		const b = await line(4).boundingBox();
		await drag({ x: a.x + 60, y: a.y + 3 }, { x: b.x + 200, y: b.y + b.height - 3 });
		await waitCards(1);
		check(`${width}: dragging over lines 4 and 5 makes ONE card at once, and its marker (the shared AskMarks look) shows on the still`, (await page.getByTestId('ask-card').count()) === 1 && (await page.locator('[data-testid=ask-mark][data-n="1"]').count()) === 1);
		await page.getByTestId('ask-card-open').first().click();
		await page.getByTestId('ask-detail').waitFor({ timeout: 5000 });
		const pic = await page.getByTestId('ask-detail-picture').getAttribute('src');
		const size = pngSize(pic);
		check(`${width}: the card's picture is under the caps (${size.w} x ${size.h}, ${(size.w * size.h / 1e6).toFixed(2)} MP, ${size.bytes} bytes)`, Math.max(size.w, size.h) <= 1568 && size.w * size.h <= 1.3e6 + 1 && size.bytes <= 4e6);
		const quote = await page.getByTestId('ask-detail-quote').innerText();
		const title = await page.getByTestId('ask-detail-title').innerText();
		check(`${width}: and it carries the words under the box (${JSON.stringify(quote.slice(0, 40))}) and the lines they are on (${title})`, /Rent: 1,240\.00/.test(quote) && /Utilities/.test(quote) && !/Line 3 /.test(quote) && !/Line 6 /.test(quote) && /lines? 4-5/.test(title));
		await page.keyboard.press('Escape');

		// ---- Draw on the same still
		await page.getByTestId('ask-tool-draw').click();
		await page.waitForTimeout(400);
		const c = await line(7).boundingBox();
		await page.mouse.move(c.x + 40, c.y + 4);
		await page.mouse.down();
		await page.mouse.move(c.x + 160, c.y + 18, { steps: 6 });
		await page.mouse.move(c.x + 260, c.y + 4, { steps: 6 });
		await page.mouse.up();
		await page.getByTestId('ask-draw-add').click({ timeout: 8000 });
		await waitCards(2);
		check(`${width}: a drawing is a second card, its strokes stay on the still, and the area's marker is still there`, (await page.getByTestId('ask-card').count()) === 2 && (await page.locator('[data-testid=ask-mark][data-n="2"]').count()) >= 1 && (await page.locator('[data-testid=ask-mark][data-n="1"]').count()) >= 1);
		await page.screenshot({ path: path.join(SHOTS, `ask-panel-area-${width}.png`) });

		// ---- Select: the words are back, scroll works, no layer
		// the card's comment box opened by itself over the panel: close it, as a person would
		await page.keyboard.press('Escape');
		await page.getByTestId('ask-tool-select').click();
		await page.waitForFunction(() => document.querySelectorAll('[data-testid=ask-panel-still]').length === 0, null, { timeout: 5000 });
		const before = await page.getByTestId('asktext-view').evaluate((el) => el.closest('.overflow-auto').scrollTop);
		await page.getByTestId('asktext-view').hover();
		await page.mouse.wheel(0, 300);
		await page.waitForTimeout(300);
		const after = await page.getByTestId('asktext-view').evaluate((el) => el.closest('.overflow-auto').scrollTop);
		check(`${width}: with Select the still is gone and the words scroll again (${before} to ${after})`, (await page.getByTestId('ask-layer').count()) === 0 && after > before);

		// ---- a different size drops the still
		await tool('ask-tool-area');
		await page.getByTestId('ask-panel-still').waitFor({ timeout: 8000 });
		await setViewport(app, page, width, height - 120, 700);
		check(`${width}: when the panel changes size the still is dropped (and Select is back)`, (await page.getByTestId('ask-panel-still').count()) === 0 && (await page.getByTestId('ask-tool-select').getAttribute('aria-pressed')) === 'true');
		await setViewport(app, page, width, height, 500);
		check(`${width}: no horizontal overflow (${await overflow()}px)`, (await overflow()) <= 0);
	}

	// ---- a page zoom: the picture must be of the same place the words are (the page measures in CSS pixels, the window in its own)
	for (const zoom of [1.5, 0.8]) {
		await goChat(1440, 900, `zoom${zoom}`);
		await mainWindow(app)('w.webContents.setZoomFactor(a[0]);', zoom);
		await page.waitForTimeout(800);
		await openFile(NAME, 'asktext-view');
		await tool('ask-tool-area');
		// no still at all (the picture was refused or dropped) is a failure of this zoom, not the end of the spec: the other zoom still runs
		const there = await page.getByTestId('ask-panel-still').waitFor({ timeout: 8000 }).then(() => true, () => false);

		if (!there) {
			check(`zoom ${zoom}: the still is the panel and not another part of the window (no still was made)`, false);
			await mainWindow(app)('w.webContents.setZoomFactor(1);');
			await page.waitForTimeout(500);
			continue;
		}

		const zr = await region().boundingBox();
		await page.getByTestId('ask-panel-still').evaluate((el) => { el.style.visibility = 'hidden'; });
		await page.getByTestId('ask-pill-dock').evaluate((el) => { el.style.visibility = 'hidden'; });
		const src = await page.getByTestId('ask-panel-img').evaluate((i) => i.src);
		const truth = async (rect) => `data:image/png;base64,${await mainWindow(app)('const img = await w.webContents.capturePage({ x: Math.round(a[1].x * a[0]), y: Math.round(a[1].y * a[0]), width: Math.round(a[1].width * a[0]), height: Math.round(a[1].height * a[0]) }); return img.toPNG().toString("base64");', zoom, rect)}`;
		const zd = await compareUrls(src, await truth({ x: zr.x, y: zr.y, width: zr.width, height: zr.height }));
		const zo = await compareUrls(src, await truth({ x: zr.x, y: zr.y + 60, width: zr.width, height: zr.height - 60 }));
		await page.getByTestId('ask-panel-still').evaluate((el) => { el.style.visibility = ''; });
		await page.getByTestId('ask-pill-dock').evaluate((el) => { el.style.visibility = ''; });
		check(`zoom ${zoom}: the still is the panel and not another part of the window (difference ${zd.toFixed(1)}, against a region 60px lower ${zo.toFixed(1)})`, zd < 25 && zd < zo * 0.6);
		await page.getByTestId('ask-tool-select').click();
		await mainWindow(app)('w.webContents.setZoomFactor(1);');
		await page.waitForTimeout(500);
	}

	// ---- a stale first frame: the page has laid out a change (the toolbar wrapping) but the window has not painted it yet, so the first picture is of where the
	// words WERE (seen flaky at every width and zoom, a picture about one toolbar row too high). The spec makes the window answer its first capture from a region
	// one row higher (the stale frame) and then truthfully; the still must still be the panel as it is, because a picture is only kept once two in a row agree.
	{
		await goChat(1440, 900, 'stale');
		await openFile(NAME, 'asktext-view');
		await mainWindow(app)('const orig = w.webContents.capturePage.bind(w.webContents); let n = 0; globalThis.__orig = w.webContents.capturePage; w.webContents.capturePage = (r) => (n++ === 0 ? orig({ ...r, y: Math.max(0, r.y - 36) }) : orig(r));');
		await tool('ask-tool-area');
		await page.getByTestId('ask-panel-still').waitFor({ timeout: 8000 });
		await mainWindow(app)('w.webContents.capturePage = globalThis.__orig; delete globalThis.__orig;');
		const sl = await region().boundingBox();
		const ssrc = await page.getByTestId('ask-panel-img').evaluate((i) => i.src);
		await page.getByTestId('ask-panel-still').evaluate((el) => { el.style.visibility = 'hidden'; });
		await page.getByTestId('ask-pill-dock').evaluate((el) => { el.style.visibility = 'hidden'; });
		const sd = await compare(ssrc, { x: sl.x, y: sl.y, width: sl.width, height: sl.height });
		const so = await compare(ssrc, { x: sl.x, y: sl.y + 36, width: sl.width, height: sl.height - 36 });
		await page.getByTestId('ask-panel-still').evaluate((el) => { el.style.visibility = ''; });
		await page.getByTestId('ask-pill-dock').evaluate((el) => { el.style.visibility = ''; });
		check(`stale frame: the still is the panel as it is now, not the stale first picture (difference ${sd.toFixed(1)}, against a region 36px lower ${so.toFixed(1)})`, sd < 5 && sd < so * 0.5);
		await page.getByTestId('ask-tool-select').click();
	}

	// ---- a log that follows itself: the still and the words stay one moment
	await goChat(1440, 900, 'log');
	if (!(await page.getByTestId('side-panel').count())) await page.getByTestId('side-panel-toggle').click();
	await page.getByTestId('side-tab-logs').click();
	await page.getByTestId('logs-lines').waitFor({ timeout: 15000 });
	await page.waitForFunction(() => (document.querySelector('[data-testid=logs-lines]')?.textContent ?? '').length > 40, null, { timeout: 15000 });
	check('log: Follow is on and the log is one part of words', (await page.locator('[data-testid=logs-view] input[type=checkbox]').isChecked()) && (await page.getByTestId('logs-lines').getAttribute('data-ask-from')) === 'log');
	await tool('ask-tool-area');
	await page.getByTestId('ask-panel-still').waitFor({ timeout: 8000 });
	const logText = () => page.getByTestId('logs-lines').evaluate((el) => el.textContent);
	const logTop = () => page.getByTestId('logs-lines').evaluate((el) => el.scrollTop);
	const t0 = await logText();
	const s0 = await logTop();
	await page.waitForTimeout(7000);
	check('log: with the still on, the log is not read again or scrolled for two refresh periods, and the still stays', (await logText()) === t0 && (await logTop()) === s0 && (await page.getByTestId('ask-panel-still').count()) === 1);
	const lg = await page.getByTestId('ask-panel-still').boundingBox();
	await drag({ x: lg.x + 30, y: lg.y + 40 }, { x: lg.x + lg.width - 30, y: lg.y + 70 });
	await waitCards(1);
	await page.getByTestId('ask-card-open').first().click();
	await page.getByTestId('ask-detail').waitFor({ timeout: 5000 });
	const lq = await page.getByTestId('ask-detail-quote').innerText().catch(() => '');
	check(`log: the card has the picture and words that are in the log (${JSON.stringify(lq.slice(0, 30))})`, lq.length > 0 && t0.replace(/\s+/g, ' ').includes(lq.replace(/\s+/g, ' ').trim().split(' ').slice(0, 3).join(' ')) && (await page.getByTestId('ask-detail-picture').count()) === 1);
	await page.keyboard.press('Escape');
	// the words change under the still (a log written to): the still is dropped, never kept beside other words
	await page.getByTestId('logs-lines').evaluate((el) => { el.append(document.createTextNode('\nnew line written')); });
	await page.waitForFunction(() => document.querySelectorAll('[data-testid=ask-panel-still]').length === 0, null, { timeout: 5000 });
	check('log: when the words change under the still, the still is dropped and Select is back', (await page.getByTestId('ask-tool-select').getAttribute('aria-pressed')) === 'true');

	// ---- a Word file
	await goChat(1440, 900, 'docx');
	await openFile('plan.docx', 'askdocx-view');
	await tool('ask-tool-area');
	await page.getByTestId('ask-panel-still').waitFor({ timeout: 8000 });
	const p2 = await page.getByTestId('askdocx-view').locator('[data-para="2"], p').nth(1).boundingBox();
	await drag({ x: p2.x + 8, y: p2.y + 2 }, { x: p2.x + p2.width - 8, y: p2.y + p2.height - 2 });
	await waitCards(1);
	await page.getByTestId('ask-card-open').first().click();
	await page.getByTestId('ask-detail').waitFor({ timeout: 5000 });
	const wt = await page.getByTestId('ask-detail-title').innerText();
	check(`docx: an area over a paragraph gives a card with the picture and the words, placed in paragraphs (${wt})`, /paragraphs? \d/.test(wt) && (await page.getByTestId('ask-detail-picture').count()) === 1 && (await page.getByTestId('ask-detail-quote').innerText()).length > 0);
	await page.keyboard.press('Escape');

	// ---- the bridge: only the window's own chat page may use it, and it never reaches past the window
	const refused = await page.evaluate(async () => {
		const bridge = window.desktop.capture;
		const own = await bridge.panel({ x: 0, y: 0, width: 200, height: 200 });
		const tiny = await bridge.panel({ x: 0, y: 0, width: 2, height: 2 });
		const off = await bridge.panel({ x: 99999, y: 99999, width: 200, height: 200 });
		const frame = document.createElement('iframe');
		frame.sandbox = 'allow-scripts';
		frame.srcdoc = '<script>parent.postMessage({ hasBridge: typeof window.desktop }, "*")</script>';
		const seen = await new Promise((res) => { addEventListener('message', (e) => res(e.data), { once: true }); document.body.append(frame); setTimeout(() => res(null), 3000); });
		frame.remove();

		return { own: own.ok === true && own.url.startsWith('data:image/png;base64,'), tiny: tiny.ok, off: off.ok, frameHasBridge: seen?.hasBridge };
	});
	check('the bridge answers the chat page for its own window only (a tiny region and one off the window are refused; a frame inside the page has no bridge)', refused.own && refused.tiny === false && refused.off === false && refused.frameHasBridge === 'undefined');

	// ---- 390: a phone has no side panel and no tools
	await setViewport(app, page, 390, 844, 800);
	check('390: no side panel and no Area or Draw tools, and nothing overflows', (await page.getByTestId('ask-tool-area').count()) === 0 && (await overflow()) <= 0);
	await page.screenshot({ path: path.join(SHOTS, 'ask-panel-area-390.png') });
} catch (error) {
	const page = await app.firstWindow().catch(() => null);
	if (page) await page.screenshot({ path: path.join(SHOTS, 'ask-panel-area-failed.png') }).catch(() => {});
	console.log('FAILED with the window at', SHOTS);
	throw error;
} finally {
	await app.close().catch(() => {});
}

const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
