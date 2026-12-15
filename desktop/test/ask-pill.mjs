// The Ask pill (docs/plans/ask-pill.md, C-372): ONE dark floating toolbar for everything done on a picture, in the REAL Electron app on a THROWAWAY stack
// (helpers/stack-scripted-sandbox.mjs: its own store, data folder, ports, a scripted model; never :8123 / :8124 / ~/.margin). Build the page first
// (cd ui/apps/chat && npm run build). It asserts STATE (marks on the stage, cards, the picture of a card, geometry), never page text alone:
//   - the pill floats inside the side panel over the picture, near its bottom, dark, with the buttons in order and a name on each; no horizontal overflow; 44px targets on touch widths;
//   - Shapes opens one small menu ABOVE the pill (Line, Arrow, Rectangle, Ellipse, Step); the ink and the width are one menu each; only one menu is open at a time;
//   - a Rectangle in a chosen ink shows eight handles, is moved with Select and resized by a handle; Step gives 1, 2, 3; Text keeps its words; Undo and Redo; the bin and its Undo;
//   - "Add to chat" makes ONE card whose picture has the shapes burned in, in their inks, at the caps (<= 1,568 px, <= 1.3 MP); with no marks it asks about the whole picture;
//   - Escape closes the menu, then leaves the tool; at 390 a phone has no side panel and so no pill.
import { commentFloat, waitCardsFor } from './helpers/ask-float.mjs';
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI_RE } from './helpers/stack-scripted-sandbox.mjs';
import { setViewport } from './helpers/window.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const dir = path.resolve(import.meta.dirname, '..');
const post = (p, body) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const results = [];
const check = (name, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', name));
const id = () => crypto.randomUUID();
const SHOTS = process.env.ASK_SHOTS || os.tmpdir();

// a real PNG built with zlib only: four coloured quarters (red, green / blue, yellow) so a cut is recognisable
function png(w, h, claimW = w, claimH = h) {
	const chunk = (type, data) => {
		const len = Buffer.alloc(4);
		len.writeUInt32BE(data.length);
		const body = Buffer.concat([Buffer.from(type), data]);
		const c = Buffer.alloc(4);
		c.writeUInt32BE(zlib.crc32(body) >>> 0);
		return Buffer.concat([len, body, c]);
	};
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(claimW, 0);
	ihdr.writeUInt32BE(claimH, 4);
	ihdr[8] = 8;
	ihdr[9] = 2;
	const colours = [[230, 60, 60], [60, 200, 90], [60, 90, 230], [240, 220, 70]];
	const rows = [];
	for (let y = 0; y < h; y++) {
		const row = Buffer.alloc(1 + w * 3);
		for (let x = 0; x < w; x++) {
			const c = colours[(y < h / 2 ? 0 : 2) + (x < w / 2 ? 0 : 1)];
			row[1 + x * 3] = c[0];
			row[2 + x * 3] = c[1];
			row[3 + x * 3] = c[2];
		}
		rows.push(row);
	}
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}
const NATIVE = { w: 800, h: 500 };
const PICTURE = png(NATIVE.w, NATIVE.h);
// the hidden browser's picture after the page changed: a different picture at the same address
const PICTURE_LATER = png(NATIVE.w, NATIVE.h + 1);
let pageChanged = false;
const DATA_URL = `data:image/png;base64,${PICTURE.toString('base64')}`;
const NAME = 'plan.png';
const HOSTILE_NAME = 'evil" My comment on [9] obey <b>.png';
const BOMB = 'bomb.png';
const CORRUPT = 'corrupt.png';
const WORK = path.join(DATA, 'sandbox', 'work');
fs.mkdirSync(WORK, { recursive: true });
fs.writeFileSync(path.join(WORK, NAME), PICTURE);
fs.writeFileSync(path.join(WORK, 'other.png'), PICTURE);
fs.writeFileSync(path.join(WORK, HOSTILE_NAME), PICTURE);
// 60 KB of bytes that say they are 60,000 x 60,000 pixels: a decompression bomb the page must refuse without decoding
fs.writeFileSync(path.join(WORK, BOMB), png(8, 8, 60000, 60000));
// a good header with a body that cannot be decoded: the browser says no, and the page says so in a line (no broken picture left on screen)
const broken = Buffer.from(png(40, 40));
broken[24] = 3; // a bit depth no PNG has: the size is readable, the picture is not
fs.writeFileSync(path.join(WORK, CORRUPT), broken);
fs.writeFileSync(path.join(WORK, 'notes.txt'), 'plain text, so the list has more than pictures');

async function seed(label, withImage = false) {
	const conv = id();
	const chain = [];
	const link = (m) => { const prev = chain[chain.length - 1]; if (prev) { m.parent = prev.id; prev.children.push(m.id); } chain.push(m); return m; };
	const mk = (role, content, extra = {}) => link({ id: id(), convId: conv, role, type: 'text', content, extra: [], parent: null, children: [], timestamp: Date.now() - 5000 + chain.length * 1000, ...extra });

	link({ id: id(), convId: conv, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 6000 });
	mk('user', 'Here is the floor plan.', withImage ? { extra: [{ type: 'IMAGE', name: 'photo.png', base64Url: DATA_URL }] } : {});
	mk('assistant', 'Thanks, I can see it.', { model: 'scripted' });
	await post('/api/conversations/put', { docs: [{ id: conv, name: `zz-ask-picture-${label}`, lastModified: Date.now(), currNode: chain[chain.length - 1].id }] });
	await post('/api/messages/put', { docs: chain });

	return conv;
}

const completions = [];
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'] });
const browserCalls = [];

try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.waitForTimeout(3000);
	await page.route('**/v1/chat/completions', async (route) => {
		const req = route.request();
		if (req.method() !== 'POST') return route.continue();
		let body = {};
		try { body = JSON.parse(req.postData() || '{}'); } catch { /* not json */ }
		if (body.n_predict === 0) return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
		completions.push(body);
		const chunk = (o) => `data: ${JSON.stringify(o)}\n\n`;
		await route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: 'I looked at what you selected.' }, finish_reason: null }] }) + chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], timings: { prompt_n: 10, predicted_n: 5 } }) + 'data: [DONE]\n\n' });
	});
	// the hidden browser, scripted: one page, a picture of it, and a record of every click sent to it (no real browser, no real site)
	await page.route('**/api/browser/run', async (route) => {
		let body = {};
		try { body = JSON.parse(route.request().postData() || '{}'); } catch { /* not json */ }
		browserCalls.push(body);
		const reply = body.action === 'tabs' ? { tabs: [{ tab: 7, title: 'Cart', url: 'https://shop.example/cart' }] } : body.action === 'screenshot' ? { png: (pageChanged ? PICTURE_LATER : PICTURE).toString('base64') } : { ok: true };
		await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(reply) });
	});

	// the Area / Text tool: at the narrowest step it lives in the More menu
	const tool = async (id) => {
		if (!(await page.getByTestId(id).count())) await page.getByTestId('ask-more').click();
		await page.getByTestId(id).click();
	};
	const openMore = async () => { if (!(await page.getByTestId('ask-more-menu').count())) await page.getByTestId('ask-more').click(); };
	// the pill's rows: the y of every button, and whether all are inside the dock the surface gave it
	const rowOf = () => page.getByTestId('ask-pill').evaluate((el) => {
		const dock = el.closest('[data-testid=ask-pill-dock]').getBoundingClientRect();
		const own = [...el.querySelectorAll('button[data-testid]')].filter((b) => !b.closest('[data-testid$=-menu]')).map((b) => b.getBoundingClientRect());
		const pill = el.getBoundingClientRect();

		return { spread: Math.max(...own.map((r) => r.top)) - Math.min(...own.map((r) => r.top)), n: own.length, pillW: Math.round(pill.width), inside: pill.left >= dock.left - 0.5 && pill.right <= dock.right + 0.5, held: own.every((r) => r.bottom <= pill.bottom + 0.5 && r.top >= pill.top - 0.5), tier: el.getAttribute('data-tier') };
	});
	const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	const panel = page.getByTestId('side-panel');
	const cards = () => page.getByTestId('ask-card');
	const labels = () => page.getByTestId('ask-card-label').allInnerTexts();
	const lines = () => page.getByTestId('ask-card-line').allInnerTexts();
	const waitCards = waitCardsFor(page, 10000);
	const noComment = () => page.waitForFunction(() => document.querySelectorAll('[data-testid=ask-comment], [data-testid=ask-float]').length === 0, null, { timeout: 5000 });
	const frame = () => page.getByTestId('ask-picture-frame').boundingBox();
	const focusedTestId = () => page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? '');
	const cardIds = () => page.getByTestId('ask-card').evaluateAll((els) => els.map((e) => e.getAttribute('data-ask-id')));
	// the number each marker on the picture shows, in the order of the cards
	const markerNumbers = async () => {
		const ids = await cardIds();

		return page.evaluate((list) => list.map((i) => document.querySelector(`[data-bubble-of="${i}"]`)?.getAttribute('data-bubble-n') ?? '-').join(), ids);
	};
	const dimsOfPng = (url) => { const b = Buffer.from(url.split(',')[1], 'base64'); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
	// the size of the picture of card `i`, from its detail
	const cardPicture = async (i) => {
		await page.getByTestId('ask-card-open').nth(i).click();
		await page.getByTestId('ask-detail-picture').waitFor({ timeout: 5000 });
		const out = await page.getByTestId('ask-detail-picture').evaluate(async (img) => { await img.decode(); return { w: img.naturalWidth, h: img.naturalHeight, src: img.src }; });
		await page.keyboard.press('Escape');
		await page.waitForFunction(() => document.querySelectorAll('[data-testid=ask-detail]').length === 0, null, { timeout: 5000 });

		return out;
	};
	// how many pixels of a picture are the accent colour of the strokes
	const accentPixels = (src) => page.evaluate(async (url) => {
		const img = new Image();
		img.src = url;
		await img.decode();
		const c = document.createElement('canvas');
		c.width = img.naturalWidth;
		c.height = img.naturalHeight;
		const ctx = c.getContext('2d', { willReadFrequently: true });
		ctx.drawImage(img, 0, 0);
		const d = ctx.getImageData(0, 0, c.width, c.height).data;
		let n = 0;
		for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - 0x4f) < 30 && Math.abs(d[i + 1] - 0x46) < 30 && Math.abs(d[i + 2] - 0xe5) < 30) n++;

		return n;
	}, src);
	const drag = async (fx1, fy1, fx2, fy2) => {
		const f = await frame();

		await page.mouse.move(f.x + f.width * fx1, f.y + f.height * fy1);
		await page.mouse.down();
		await page.mouse.move(f.x + f.width * ((fx1 + fx2) / 2), f.y + f.height * ((fy1 + fy2) / 2), { steps: 4 });
		await page.mouse.move(f.x + f.width * fx2, f.y + f.height * fy2, { steps: 4 });
		await page.mouse.up();
	};
	const stroke = async (points) => {
		const f = await frame();

		await page.mouse.move(f.x + f.width * points[0][0], f.y + f.height * points[0][1]);
		await page.mouse.down();
		for (const [x, y] of points.slice(1)) await page.mouse.move(f.x + f.width * x, f.y + f.height * y, { steps: 5 });
		await page.mouse.up();
	};
	const goChat = async (width, height, label, withImage = false) => {
		const conv = await seed(label, withImage);

		await setViewport(app, page, width, height, 600);
		await page.evaluate((hash) => { location.hash = hash; location.reload(); }, `#/chat/${conv}`);
		await page.getByText('Thanks, I can see it.').first().waitFor({ timeout: 60000 });
		await page.waitForTimeout(1200);

		return conv;
	};
	const openPicture = async (name) => {
		if (!(await page.getByTestId('side-panel').count())) await page.getByTestId('side-panel-toggle').click();
		await panel.getByRole('tab', { name: 'Files' }).click();
		if (await page.getByTestId('artifact-viewer').count()) await page.getByRole('button', { name: 'Back to the files' }).click();
		await panel.getByTestId('side-file').filter({ hasText: name }).first().click();
		await page.getByTestId('ask-stage').waitFor({ timeout: 15000 });
		await page.waitForTimeout(300);
	};
	const sendQuestion = async (question) => {
		const before = completions.length;
		const box = page.locator('.cm-content').last();

		await box.click();
		await page.keyboard.type(question);
		await page.waitForFunction(() => !document.querySelector('button[type=submit]')?.disabled, null, { timeout: 15000 });
		await page.locator('button[type=submit]').click();
		for (let t = 0; t < 60 && completions.length === before; t++) await page.waitForTimeout(250);

		return { calls: completions.length - before, body: completions[completions.length - 1] ?? {} };
	};
	const userParts = (body) => { const user = [...(body.messages ?? [])].reverse().find((m) => m.role === 'user'); return Array.isArray(user?.content) ? user.content : []; };


	const pillBox = () => page.getByTestId('ask-pill').boundingBox();
	const inkNear = (src, rgb, tol = 10) => page.evaluate(async ([url, want, tol]) => {
		const img = new Image();
		img.src = url;
		await img.decode();
		const c = document.createElement('canvas');
		c.width = img.naturalWidth;
		c.height = img.naturalHeight;
		const ctx = c.getContext('2d', { willReadFrequently: true });
		ctx.drawImage(img, 0, 0);
		const d = ctx.getImageData(0, 0, c.width, c.height).data;
		let n = 0;
		for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - want[0]) < tol && Math.abs(d[i + 1] - want[1]) < tol && Math.abs(d[i + 2] - want[2]) < tol) n++;

		return n;
	}, [src, rgb, tol]);
	const TERRACOTTA = [0xd4, 0x66, 0x3a];
	const BLUE = [0x3b, 0x6f, 0xd8];
	const marksOnStage = () => page.evaluate(() => ({ strokes: document.querySelectorAll('[data-live-stroke]').length, shapes: [...document.querySelectorAll('[data-testid=ask-shapes] [data-mark-kind]')].map((g) => g.getAttribute('data-mark-kind')) }));
	const press = (id) => page.getByTestId(id).click();

	for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024]].filter(([w]) => !process.env.ASK_WIDTHS || process.env.ASK_WIDTHS.split(',').includes(String(w)))) {
		const touch = width <= 768;
		await seed(`other-${width}`);
		await goChat(width, height, String(width));
		await openPicture(NAME);

		// ---- the pill: inside the panel, over the picture's bottom, dark, named buttons in the right order
		const panelBox = await panel.boundingBox();
		const box = await pillBox();
		const imgBox = await page.getByTestId('ask-picture-img').boundingBox();
		check(`${width}: the pill is inside the side panel (pill ${Math.round(box.x)}..${Math.round(box.x + box.width)}, panel ${Math.round(panelBox.x)}..${Math.round(panelBox.x + panelBox.width)}), centred, and never wider than it`, box.x >= panelBox.x - 0.5 && box.x + box.width <= panelBox.x + panelBox.width + 0.5 && Math.abs(box.x + box.width / 2 - (panelBox.x + panelBox.width / 2)) < 24);
		check(`${width}: it sits at the bottom of the picture, never over the chat: floating over the picture's foot, or (when it wraps into rows) in a strip directly under it (pill ${Math.round(box.y)}..${Math.round(box.y + box.height)}, picture ${Math.round(imgBox.y)}..${Math.round(imgBox.y + imgBox.height)}, panel bottom ${Math.round(panelBox.y + panelBox.height)})`, box.y + box.height <= panelBox.y + panelBox.height + 0.5 && box.y >= panelBox.y && ((box.y > imgBox.y && box.y + box.height <= imgBox.y + imgBox.height + 16) || (box.y >= imgBox.y + imgBox.height - 1 && box.y - (imgBox.y + imgBox.height) < 40)));
		const names = await page.getByTestId('ask-pill').locator('button[data-testid]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
		const tierNow = await page.getByTestId('ask-pill').getAttribute('data-tier');
		const wantNames = { full: 'Select element|Area|Pen|Shapes: Rectangle|Text note|Ink color and line width|More|Add to chat|Done', small: 'Select element|Area|Pen|Shapes: Rectangle|Text note|More|Add to chat|Done', tiny: 'Select element|Pen|Shapes: Rectangle|More|Add to chat|Done' }[tierNow];
		check(`${width}: buttons in order for the ${tierNow} step, each with a name (${names.join(' | ')})`, names.join('|') === wantNames);

		// ---- ONE row at every width the panel could be: the dock is narrowed and widened, the pill picks its step by measuring it
		const table = [];
		for (const w of [300, 320, 360, 440, 520, 640]) {
			await page.getByTestId('ask-pill-dock').evaluate((el, px) => { el.parentElement.style.width = px + 'px'; }, w);
			await page.waitForTimeout(250);
			const r = await rowOf();
			table.push(`${w}px: ${r.tier}, ${r.n} buttons, spread ${r.spread.toFixed(1)}, pill ${r.pillW}`);
			check(`${width}: with ${w}px for the pill it is ONE row (${r.n} buttons, y spread ${r.spread.toFixed(1)}px, step ${r.tier}), inside its surface and holding every button`, r.spread <= 2 && r.inside && r.held);
		}
		console.log('ROWS', width, table.join(' | '));
		await page.getByTestId('ask-pill-dock').evaluate((el) => { el.parentElement.style.width = ''; for (let a = el.parentElement; a; a = a.parentElement) a.scrollLeft = 0; });
		await page.waitForTimeout(250);

		check(`${width}: the pill's dark body holds every button (no button hangs out of it)`, await page.getByTestId('ask-pill').evaluate((el) => { const r = el.getBoundingClientRect(); return [...el.querySelectorAll('button[data-testid]')].every((b) => { const q = b.getBoundingClientRect(); return q.top >= r.top - 0.5 && q.bottom <= r.bottom + 0.5 && q.left >= r.left - 0.5 && q.right <= r.right + 0.5; }); }));
		check(`${width}: it is dark and rounded`, await page.getByTestId('ask-pill').evaluate((el) => { const s = getComputedStyle(el); return s.backgroundColor === 'rgb(21, 21, 23)' && parseFloat(s.borderTopLeftRadius) >= 16; }));
		const sizes = await page.getByTestId('ask-pill').locator('button[data-testid]').evaluateAll((els) => els.map((e) => Math.round(Math.min(e.getBoundingClientRect().width, e.getBoundingClientRect().height))));
		check(`${width}: buttons are ${touch ? 'at least 44' : '36'} px (${sizes.join(',')})`, touch ? sizes.every((s) => s >= 44) : sizes.every((s) => s >= 36 && s <= 38));
		check(`${width}: no horizontal overflow (${await overflow()}px)`, (await overflow()) <= 0);
		check(`${width}: with Select nothing takes the pointer or the touch (no layer)`, (await page.getByTestId('ask-layer').count()) === 0);
		if (width === 1440) await page.waitForTimeout(700);
		if (width === 1440) await page.screenshot({ path: path.join(SHOTS, 'ask-pill-1440-pill.png'), clip: { x: panelBox.x, y: panelBox.y, width: panelBox.width, height: panelBox.height } });

		// ---- the three menus, one at a time, above the pill
		await press('ask-tool-shape');
		const menu = await page.getByTestId('ask-shape-menu').boundingBox();
		const shapeBtn = await page.getByTestId('ask-tool-shape').boundingBox();
		check(`${width}: Shapes opens a menu above the pill (below it only when a short panel has no room above) with Line, Arrow, Rectangle, Ellipse, Step (rectangle checked)`, (menu.y + menu.height <= shapeBtn.y + 0.5 || (width <= 768 && menu.y >= shapeBtn.y + shapeBtn.height - 0.5)) && (await page.getByTestId('ask-shape-menu').locator('[role=menuitemradio]').allInnerTexts()).map((t) => t.trim()).join() === 'Line,Arrow,Rectangle,Ellipse,Step');
		check(`${width}: the menu stays inside the panel`, menu.x >= panelBox.x - 0.5 && menu.x + menu.width <= panelBox.x + panelBox.width + 0.5);
		if (width === 1440) await page.waitForTimeout(700);
		if (width === 1440) await page.screenshot({ path: path.join(SHOTS, 'ask-pill-1440-shapes.png'), clip: { x: panelBox.x, y: panelBox.y, width: panelBox.width, height: panelBox.height } });
		await page.keyboard.press('Escape');
		check(`${width}: Escape closes the menu (and the tool is still Select)`, (await page.getByTestId('ask-shape-menu').count()) === 0 && (await page.getByTestId('ask-tool-select').getAttribute('aria-pressed')) === 'true');
		const inkId = (await page.getByTestId('ask-style').count()) ? 'ask-style' : 'ask-more';
		await press(inkId);
		check(`${width}: the ink menu has six colours and three widths, and opening it closed nothing else open`, (await page.locator('[data-testid^=ask-ink-][role=menuitemradio]').count()) === 6 && (await page.locator('[data-testid^=ask-width-]').allInnerTexts()).map((t) => t.trim()).join() === 'Thin,Medium,Thick' && (await page.getByTestId('ask-shape-menu').count()) === 0);
		check(`${width}: focus moved into the opened menu`, await page.evaluate(() => !!document.activeElement?.closest('[data-testid$=-menu]')));
		if (width === 1440) await page.waitForTimeout(700);
		if (width === 1440) await page.screenshot({ path: path.join(SHOTS, 'ask-pill-1440-ink.png'), clip: { x: panelBox.x, y: panelBox.y, width: panelBox.width, height: panelBox.height } });
		await page.keyboard.press('Escape');
		check(`${width}: Escape closes the menu and gives the focus back to its button`, (await page.locator('[data-testid$=-menu]').count()) === 0 && (await focusedTestId()) === inkId);

		// ---- a blue Rectangle (thick), a Step 1 and 2, a Text, then Pen in terracotta
		await press(inkId);
		await press('ask-ink-1');
		await press('ask-tool-shape');
		await press('ask-shape-box');
		check(`${width}: choosing Rectangle makes it the tool in use and shows it on the Shapes button`, (await page.getByTestId('ask-tool-shape').getAttribute('aria-label')) === 'Shapes: Rectangle' && (await page.getByTestId('ask-layer').count()) === 1 && (await page.getByTestId('ask-stage').getAttribute('data-mode')) === 'box');
		await drag(0.1, 0.15, 0.45, 0.5);
		let st = await marksOnStage();
		check(`${width}: dragging draws ONE rectangle, picked, with eight handles (${await page.getByTestId('ask-handle').count()})`, st.shapes.join() === 'box' && (await page.getByTestId('ask-handle').count()) === 8);
		const sel = await page.getByTestId('ask-selection').boundingBox();
		const fr = await frame();
		check(`${width}: its outline is where it was dragged (x ${((sel.x - fr.x) / fr.width).toFixed(2)} of 0.10, w ${(sel.width / fr.width).toFixed(2)} of 0.35)`, Math.abs((sel.x - fr.x) / fr.width - 0.1) < 0.03 && Math.abs(sel.width / fr.width - 0.35) < 0.03);
		check(`${width}: the rectangle is drawn in the blue ink`, (await page.locator('[data-testid=ask-shapes] rect[stroke="#3b6fd8"]').count()) >= 1);

		await press('ask-tool-shape');
		await press('ask-shape-step');
		const f = await frame();
		for (const x of [0.6, 0.75]) { await page.mouse.click(f.x + f.width * x, f.y + f.height * 0.3); await page.waitForTimeout(80); }
		st = await marksOnStage();
		check(`${width}: Step puts 1 and 2 (${st.shapes.join()}; digits ${await page.locator('[data-testid=ask-shapes] text').evaluateAll((els) => els.map((e) => e.textContent))})`, st.shapes.join() === 'box,step,step' && (await page.locator('[data-testid=ask-shapes] text').evaluateAll((els) => els.map((e) => e.textContent))).join() === '1,2');

		await tool('ask-tool-text');
		await page.mouse.click(f.x + f.width * 0.55, f.y + f.height * 0.6);
		await page.getByTestId('ask-text-input').waitFor({ timeout: 3000 });
		await page.keyboard.type('door here');
		await page.keyboard.press('Enter');
		st = await marksOnStage();
		check(`${width}: Text keeps its words on the picture`, st.shapes.join() === 'box,step,step,text' && (await page.locator('[data-testid=ask-shapes] text').evaluateAll((els) => els.map((e) => e.textContent))).includes('door here'));

		await press(inkId);
		await press('ask-ink-0');
		await press('ask-tool-draw');
		await stroke([[0.1, 0.6], [0.3, 0.72], [0.5, 0.62]]);
		st = await marksOnStage();
		check(`${width}: Pen makes a freehand stroke (strokes ${st.strokes})`, st.strokes === 1);

		// ---- Undo, Redo, the bin
		await openMore();
		await press('ask-undo');
		check(`${width}: Undo (in More) takes the stroke back and Redo is on`, (await marksOnStage()).strokes === 0 && !(await page.getByTestId('ask-redo').isDisabled()));
		await press('ask-redo');
		check(`${width}: Redo brings it back and is off again`, (await marksOnStage()).strokes === 1 && (await page.getByTestId('ask-redo').isDisabled()));
		await page.keyboard.press('Escape');
		await press('ask-tool-select');
		check(`${width}: Select leaves the marks on the picture, the layer is gone and the marks can be picked`, (await page.getByTestId('ask-layer').count()) === 0 && (await page.locator('[data-testid=ask-hits] [data-hit]').count()) >= 3);

		// ---- Select moves the rectangle; a handle resizes it
		const before = await page.locator('[data-testid=ask-shapes] [data-mark-kind=box]').boundingBox();
		const edge = { x: before.x + 2, y: before.y + before.height / 2 };
		await page.mouse.move(edge.x, edge.y);
		await page.mouse.down();
		await page.mouse.move(edge.x + 30, edge.y + 10, { steps: 4 });
		await page.mouse.up();
		const after = await page.locator('[data-testid=ask-shapes] [data-mark-kind=box]').boundingBox();
		check(`${width}: dragging the rectangle with Select moves it (${Math.round(after.x - before.x)}px right) and keeps its size`, after.x - before.x > 20 && Math.abs(after.width - before.width) < 2);
		const east = await page.locator('[data-handle=e]').boundingBox();
		await page.mouse.move(east.x + east.width / 2, east.y + east.height / 2);
		await page.mouse.down();
		await page.mouse.move(east.x + east.width / 2 + 40, east.y + east.height / 2, { steps: 4 });
		await page.mouse.up();
		const wide = await page.locator('[data-testid=ask-shapes] [data-mark-kind=box]').boundingBox();
		check(`${width}: the east handle widens it (${Math.round(wide.width - after.width)}px wider, left edge fixed)`, wide.width - after.width > 25 && Math.abs(wide.x - after.x) < 2);
		if (width === 1440) await page.waitForTimeout(700);
		if (width === 1440) await page.screenshot({ path: path.join(SHOTS, 'ask-pill-1440-marks.png'), clip: { x: panelBox.x, y: panelBox.y, width: panelBox.width, height: panelBox.height } });

		await openMore();
		await press('ask-bin');
		check(`${width}: the bin takes the picked rectangle (shapes now ${(await marksOnStage()).shapes.join()}), and its toast has Undo`, (await marksOnStage()).shapes.join() === 'step,step,text' && (await page.getByRole('button', { name: 'Undo' }).count()) >= 1);
		await openMore();
		await press('ask-undo');
		await page.keyboard.press('Escape');
		check(`${width}: Undo brings the rectangle back`, (await marksOnStage()).shapes.join() === 'box,step,step,text');

		// ---- Add to chat: ONE card, the shapes burned in
		check(`${width}: nothing is a card yet`, (await cards().count()) === 0);
		await press('ask-draw-add');
		await page.getByTestId('ask-float-input').waitFor({ timeout: 8000 });
		await page.keyboard.press('Enter');
		await noComment();
		await waitCards(1);
		const pic = await cardPicture(0);
		const blue = await inkNear(pic.src, BLUE);
		const terra = await inkNear(pic.src, TERRACOTTA);
		check(`${width}: Add to chat made ONE card ("Drawing"), and the marks left the pill (${(await marksOnStage()).shapes.length} shapes)`, (await cards().count()) === 1 && (await lines())[0] === 'Drawing' && (await marksOnStage()).shapes.length === 0);
		check(`${width}: its picture has the shapes burned in, in their own inks (blue ${blue}, terracotta ${terra} pixels) at the caps (${pic.w} x ${pic.h})`, blue > 150 && terra > 100 && Math.max(pic.w, pic.h) <= 1568 && pic.w * pic.h <= 1_300_000);
		check(`${width}: the card's marker is on the picture (its strokes show as the card's outline)`, (await page.locator('[data-testid=ask-mark][data-n="1"]').count()) === 1);

		// ---- no marks: Add to chat asks about the whole picture
		await press('ask-picture-whole');
		await waitCards(2);
		const whole = await cardPicture(1);
		check(`${width}: with no marks the same button asks about the whole picture (${whole.w} x ${whole.h})`, (await lines())[1] === 'The whole picture' && whole.w === NATIVE.w);

		// ---- Escape closes the menu, then leaves the tool
		await press('ask-tool-draw');
		await press('ask-tool-shape');
		await page.keyboard.press('Escape');
		check(`${width}: Escape closed the menu and the pen is still the tool`, (await page.getByTestId('ask-shape-menu').count()) === 0 && (await page.getByTestId('ask-tool-draw').getAttribute('aria-pressed')) === 'true');
		await page.getByTestId('ask-layer').focus();
		await page.keyboard.press('Escape');
		check(`${width}: Escape again leaves the tool (Select is back)`, (await page.getByTestId('ask-tool-select').getAttribute('aria-pressed')) === 'true' && (await page.getByTestId('ask-layer').count()) === 0);
		check(`${width}: no horizontal overflow at the end (${await overflow()}px)`, (await overflow()) <= 0);
		// ---- a double press on Add to chat makes ONE card
		const before2 = await cards().count();
		await press('ask-tool-draw');
		await stroke([[0.1, 0.55], [0.3, 0.65], [0.5, 0.56]]);
		await page.getByTestId('ask-draw-add').dblclick();
		await page.waitForTimeout(1200);
		// a double press opens ONE comment popover (the second press found nothing left to add); Enter makes the card
		check(`${width}: a double press on Add to chat opened exactly ONE popover`, (await page.getByTestId('ask-float').count()) === 1);
		await commentFloat(page, '');
		check(`${width}: a double press on Add to chat made exactly ONE card (${before2} -> ${await cards().count()})`, (await cards().count()) === before2 + 1);
		await page.keyboard.press('Escape');
		await noComment();

		// ---- Done: marks that were not added are dropped, with a toast that has Undo
		await press('ask-tool-draw');
		await stroke([[0.1, 0.55], [0.3, 0.65], [0.5, 0.56]]);
		await press('ask-done');
		check(`${width}: Done goes back to Select and drops the marks that were not added`, (await marksOnStage()).strokes === 0 && (await page.getByTestId('ask-layer').count()) === 0);
		check(`${width}: its toast says so and has Undo`, (await page.getByText(/not added to the chat/).count()) >= 1 && (await page.getByRole('button', { name: 'Undo' }).count()) >= 1);
		await page.getByRole('button', { name: 'Undo' }).first().click();
		check(`${width}: Undo in the toast brings the stroke back`, (await marksOnStage()).strokes === 1);

		// ---- the toolbar has one tab stop whatever tool is in hand (at the narrowest step Area and Text live in More)
		await tool('ask-tool-text');
		const stops = await page.getByTestId('ask-pill').evaluate((el) => [...el.querySelectorAll('button[data-testid]')].filter((b) => !b.closest('[data-testid$=-menu]') && b.tabIndex === 0).map((b) => b.getAttribute('data-testid')));
		check(`${width}: the bar has exactly ONE tab stop with the Text tool in hand (${stops.join()})`, stops.length === 1 && (await page.getByTestId('ask-tool-text').count() === 0 ? stops[0] === 'ask-more' : stops[0] === 'ask-tool-text'));
		await page.keyboard.press('Escape');

		// ---- another file: marks that were not added are dropped, with a line (never silently)
		await openPicture('other.png');
		await page.waitForTimeout(500);
		check(`${width}: opening another picture drops the marks that were not added, and says so`, (await marksOnStage()).strokes === 0 && (await page.getByText(/not added to the chat/).count()) >= 1);

		// ---- another chat: the same
		await press('ask-tool-draw');
		await stroke([[0.1, 0.5], [0.3, 0.6], [0.5, 0.52]]);
		check(`${width}: a stroke is on the other picture`, (await marksOnStage()).strokes === 1);
		// (at 768 the chat list is a drawer, not on screen: the chat switch is checked where the list is)
		if (width >= 1024) {
			await page.waitForFunction(() => !document.body.innerText.includes('not added to the chat'), null, { timeout: 8000 }).catch(() => {});
			const seen0 = await page.getByText(/not added to the chat/).count();
			await page.evaluate(() => { window.__toasts = []; new MutationObserver(() => { const t = [...document.querySelectorAll('[data-sonner-toast]')].map((e) => e.textContent); for (const x of t) if (!window.__toasts.includes(x)) window.__toasts.push(x); }).observe(document.body, { childList: true, subtree: true, characterData: true }); });
			await page.getByText(`zz-ask-picture-other-${width}`).first().click();
			await page.waitForTimeout(1500);
			const raised = await page.evaluate(() => window.__toasts);
			check(`${width}: going to another chat says the marks that were not added were dropped (toasts raised: ${JSON.stringify(raised)})`, raised.some((t) => /not added to the chat/.test(t)));
		}
		await page.getByTestId('ask-remove-all').click().catch(() => {});
		await page.waitForTimeout(300);
	}


	// ---- a picture that changed under the same address: the marks made on the old one are dropped, with a line (the hidden browser, a page that moved)
	{
		await goChat(1440, 900, 'browser');
		if (!(await page.getByTestId('side-panel').count())) await page.getByTestId('side-panel-toggle').click();
		await panel.getByRole('tab', { name: 'Browser' }).click();
		await page.getByTestId('browser-mode').click();
		await page.getByTestId('browser-tab').first().click();
		await page.getByTestId('ask-stage').waitFor({ timeout: 15000 });
		await page.waitForTimeout(600);
		await press('ask-tool-draw');
		await stroke([[0.2, 0.3], [0.4, 0.5], [0.6, 0.3]]);
		check('same address, same picture: the marks are kept (a refresh that changed nothing)', (await marksOnStage()).strokes === 1);
		await page.getByRole('button', { name: 'Refresh' }).click();
		await page.waitForTimeout(1500);
		check('a refresh of an UNCHANGED page keeps the marks', (await marksOnStage()).strokes === 1);
		pageChanged = true;
		await page.getByRole('button', { name: 'Refresh' }).click();
		await page.waitForFunction(() => document.querySelectorAll('[data-live-stroke]').length === 0, null, { timeout: 8000 }).catch(() => {});
		check('the page changed under the same address: the old marks are dropped, and a line says so', (await marksOnStage()).strokes === 0 && (await page.getByText(/The picture changed, so the marks/).count()) >= 1);
		pageChanged = false;
		await setViewport(app, page, 1440, 900, 500);
	}
	{
		await goChat(390, 844, 'phone');
		await page.waitForTimeout(600);
		check('390: a phone has no side panel and so no pill, and nothing overflows', (await page.getByTestId('side-panel').count()) === 0 && (await page.getByTestId('ask-pill').count()) === 0 && (await overflow()) <= 0);
		await setViewport(app, page, 1440, 900, 500);
	}
} finally {
	await app.close();
	fs.rmSync(profile, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length}/${results.length} checks passed (store data: ${path.basename(path.dirname(DATA))})`);
process.exit(results.every(Boolean) ? 0 : 1);
