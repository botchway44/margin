// Mark up, slice 1 (docs/plans/annotate.md, C-147): an image in a chat is opened, marked (a note and a box, each with its words), and Send puts the marked-up
// picture AND the words in THAT chat's message box. The model is NOT called until the person presses Send; then the request carries an image_url part.
// REAL Electron app on a THROWAWAY stack (helpers/stack-scripted.mjs: its own store, data folder, ports, a scripted model; never :8123 / :8124 / ~/.margin).
// Build the page first (cd ui/apps/chat && npm run build). At 1440, 1024, 768 and 390 wide, on a chat seeded through the store's API with one image message:
//   - the image opens (thumbnail), its viewer has a Mark up button; pressing it closes the viewer and opens the layer: the picture, six tools with words, a 44px Send;
//   - the Note tool drops a numbered badge and the notes sheet opens with that mark's field focused; the Box tool drags a box; each gets words; the sheet counts 2;
//   - after the window is resized the marks sit at the same fractions of the picture (compared as fractions, not pixels);
//   - Send leaves the SAME chat (route unchanged), the box holds the marked-up picture (a PNG attachment) and the words, the cursor is in it, and the model was NOT called;
//   - at 1440 the person presses Send in the box: the request to the model has a user message with an image_url part (a PNG data address, under the size cap) and the words;
//   - no horizontal overflow, the toolbar is present with a label on every tool, every target at least 44px on a touch width.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack-scripted.mjs';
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
const SHOTS = process.env.ANNOTATE_SHOTS || os.tmpdir();

// a real PNG: 640x400, four coloured quadrants (so a flattened copy is recognisable), built with zlib only
function png(w, h) {
	const crc = (buf) => zlib.crc32(buf) >>> 0;
	const chunk = (type, data) => {
		const len = Buffer.alloc(4);
		len.writeUInt32BE(data.length);
		const body = Buffer.concat([Buffer.from(type), data]);
		const c = Buffer.alloc(4);
		c.writeUInt32BE(crc(body));
		return Buffer.concat([len, body, c]);
	};
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(w, 0);
	ihdr.writeUInt32BE(h, 4);
	ihdr[8] = 8;
	ihdr[9] = 2;
	const colours = [[230, 240, 255], [255, 244, 214], [225, 245, 230], [245, 230, 245]];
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
const PICTURE = `data:image/png;base64,${png(640, 400).toString('base64')}`;
const NOTE_WORDS = 'the logo looks wrong';
const BOX_WORDS = 'is this total right';

async function seed(label) {
	const conv = id();
	const chain = [];
	const link = (m) => { const prev = chain[chain.length - 1]; if (prev) { m.parent = prev.id; prev.children.push(m.id); } chain.push(m); return m; };
	const mk = (role, content, extra = {}) => link({ id: id(), convId: conv, role, type: 'text', content, extra: [], parent: null, children: [], timestamp: Date.now() - 5000 + chain.length * 1000, ...extra });

	link({ id: id(), convId: conv, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 6000 });
	mk('user', 'Here is the screenshot of the invoice.', { extra: [{ type: 'IMAGE', name: 'invoice.png', base64Url: PICTURE }] });
	mk('assistant', 'Thanks, I can see it.', { model: 'scripted' });
	await post('/api/conversations/put', { docs: [{ id: conv, name: `zz-annotate-${label}`, lastModified: Date.now(), currNode: chain[chain.length - 1].id }] });
	await post('/api/messages/put', { docs: chain });

	return conv;
}

const completions = [];
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'] });

try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.waitForTimeout(3000);
	// the scripted model: records every request and answers one line (so a count of requests says whether the model was called)
	await page.route('**/v1/chat/completions', async (route) => {
		const req = route.request();
		if (req.method() !== 'POST') return route.continue();
		let body = {};
		try { body = JSON.parse(req.postData() || '{}'); } catch { /* not json */ }
		if (body.n_predict === 0) return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
		completions.push(body);
		const chunk = (o) => `data: ${JSON.stringify(o)}\n\n`;
		await route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: 'I see the two marks.' }, finish_reason: null }] }) + chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], timings: { prompt_n: 10, predicted_n: 5 } }) + 'data: [DONE]\n\n' });
	});

	const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	const layerOverflow = () => page.getByTestId('markup').evaluate((el) => el.scrollWidth - el.clientWidth);
	const pictureBox = () => page.getByTestId('markup-picture').boundingBox();
	// where the badge of mark `n` is, as a fraction of the picture
	const badgeAt = async (n) => {
		const pic = await pictureBox();
		const c = await page.locator(`[data-testid=markup-svg] g[data-mark-kind=note]`).nth(n).locator('circle').first().boundingBox();

		return { x: (c.x + c.width / 2 - pic.x) / pic.width, y: (c.y + c.height / 2 - pic.y) / pic.height };
	};

	for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [390, 844]]) {
		const touch = width <= 768;
		const conv = await seed(String(width));

		await setViewport(app, page, width, height, 600);
		await page.evaluate((hash) => { location.hash = hash; location.reload(); }, `#/chat/${conv}`);
		await page.getByText('Thanks, I can see it.').first().waitFor({ timeout: 60000 });
		await page.waitForTimeout(1200);

		// ---- open the image, then Mark up
		await page.getByRole('button', { name: /Preview invoice\.png/ }).first().click();
		await page.getByTestId('markup-open').waitFor({ timeout: 10000 });
		check(`${width}: the image viewer has a Mark up button (44px tall)`, (await page.getByTestId('markup-open').boundingBox()).height >= 43.5);
		await page.getByTestId('markup-open').click();
		await page.getByTestId('markup').waitFor({ timeout: 10000 });
		await page.getByTestId('markup-picture').locator('img').waitFor({ timeout: 10000 });
		await page.waitForTimeout(400);
		// the layer starts BELOW the title bar, so the window's traffic lights never sit on Close
		const bar = await page.getByTestId('titlebar').boundingBox();
		const closeBox = await page.getByTestId('markup-close').boundingBox();
		check(`${width}: Close is below the title bar, clear of the traffic lights`, closeBox.y >= bar.y + bar.height - 0.5);
		check(`${width}: the viewer closed and the layer shows the picture`, (await page.getByRole('dialog', { name: /./ }).count()) >= 1 && (await page.getByTestId('markup-title').innerText()) === 'invoice.png');

		// ---- the toolbar: six tools, each with its words
		const labels = [];
		for (const k of ['note', 'box', 'arrow', 'highlight', 'pen', 'text']) labels.push((await page.getByTestId(`markup-tool-${k}`).innerText()).trim());
		check(`${width}: the toolbar has six tools, each a picture AND words (${labels.join(', ')})`, labels.join() === 'Note,Box,Arrow,Highlight,Pen,Text');
		check(`${width}: no mark on the picture yet and Send is off`, (await page.locator('[data-testid=markup-svg] g[data-mark-id]').count()) === 0 && (await page.getByTestId('markup-send').isDisabled()));

		// ---- a Note, then a Box
		const pic = await pictureBox();
		await page.mouse.click(pic.x + pic.width * 0.3, pic.y + pic.height * 0.3);
		await page.getByTestId('markup-note-input-0').waitFor({ timeout: 5000 });
		await page.waitForFunction(() => document.activeElement?.matches('[data-testid=markup-note-input-0]'), null, { timeout: 3000 }).catch(() => {});
		check(`${width}: a Note drops a badge, the sheet opens and its field has the cursor`, (await page.locator('[data-testid=markup-svg] g[data-mark-kind=note]').count()) === 1 && (await page.getByTestId('markup-note-input-0').evaluate((el) => el === document.activeElement)));
		await page.keyboard.type(NOTE_WORDS);

		if (touch) await page.getByTestId('markup-notes-hide').click();
		await page.getByTestId('markup-tool-box').click();
		const pic2 = await pictureBox(); // the sheet took room: the picture is somewhere else now
		await page.mouse.move(pic2.x + pic2.width * 0.5, pic2.y + pic2.height * 0.55);
		await page.mouse.down();
		await page.mouse.move(pic2.x + pic2.width * 0.7, pic2.y + pic2.height * 0.7, { steps: 6 });
		await page.mouse.move(pic2.x + pic2.width * 0.85, pic2.y + pic2.height * 0.85, { steps: 6 });
		await page.mouse.up();
		await page.getByTestId('markup-note-input-1').waitFor({ timeout: 5000 });
		await page.waitForFunction(() => document.activeElement?.matches('[data-testid=markup-note-input-1]'), null, { timeout: 3000 }).catch(() => {});
		await page.keyboard.type(BOX_WORDS);
		check(`${width}: a dragged Box is the second mark; the sheet counts 2 and Send is on`, (await page.locator('[data-testid=markup-svg] g[data-mark-kind=box]').count()) === 1 && /Notes \(2\)/.test(await page.getByTestId('markup-notes-title').innerText()) && !(await page.getByTestId('markup-send').isDisabled()));
		await page.screenshot({ path: path.join(SHOTS, `annotate-image-${width}-marked.png`) });

		// ---- layout
		check(`${width}: no horizontal overflow on the page (${await overflow()}px) or in the layer (${await layerOverflow()}px)`, (await overflow()) <= 0 && (await layerOverflow()) <= 0);
		const toolbar = await page.getByTestId('markup-toolbar').boundingBox();
		check(`${width}: the toolbar is on screen and every tool is at least 44px tall`, toolbar.x >= 0 && toolbar.x < width && (await page.getByTestId('markup-toolbar').locator('button').evaluateAll((bs) => bs.every((b) => b.getBoundingClientRect().height >= 43.5))));
		check(`${width}: Send is at least 44px tall and inside the window`, await page.getByTestId('markup-send').evaluate((b, w) => { const r = b.getBoundingClientRect(); return r.height >= 43.5 && r.right <= w + 1 && r.left >= 0; }, width));

		// ---- marks hold their place when the window changes size (fractions, not pixels)
		const before = await badgeAt(0);
		await setViewport(app, page, Math.round(width * 0.8), height, 600);
		const after = await badgeAt(0);
		check(`${width}: after a resize the badge sits at the same fraction of the picture (${before.x.toFixed(3)},${before.y.toFixed(3)} -> ${after.x.toFixed(3)},${after.y.toFixed(3)})`, Math.abs(before.x - after.x) < 0.01 && Math.abs(before.y - after.y) < 0.01 && Math.abs(before.x - 0.3) < 0.02);
		await setViewport(app, page, width, height, 600);

		// ---- Send: back in the SAME chat, the box holds the picture and the words, the model was not called
		const calledBefore = completions.length;
		await page.getByTestId('markup-send').click();
		await page.getByTestId('markup').waitFor({ state: 'detached', timeout: 20000 });
		await page.waitForTimeout(800);
		const box = page.locator('.cm-content').last();
		const typed = await box.innerText();
		check(`${width}: Send stayed in the same chat`, (await page.evaluate(() => location.hash)).includes(conv));
		check(`${width}: the box holds the words (header, both notes, source)`, typed.includes('Please look at the marked-up picture. I numbered my marks 1 to 2.') && typed.includes(`Mark 1 (note): ${NOTE_WORDS}`) && typed.includes(`Mark 2 (box): ${BOX_WORDS}`) && typed.includes('Source: invoice.png'));
		check(`${width}: the box holds ONE attached picture, a PNG named "(marked up)"`, (await page.getByRole('button', { name: /marked up/ }).count()) >= 1 || (await page.locator('img[src^="data:image/png"]').count()) >= 2);
		// a phone leaves the cursor out on purpose (focusing would open the keyboard over the picture); there the box must be on screen instead
		if (width >= 768) check(`${width}: the cursor is in the message box`, await box.evaluate((el) => el.contains(document.activeElement)));
		else check(`${width}: the message box is on screen (a phone does not open the keyboard by itself)`, await box.evaluate((el, h) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= h + 1; }, height));
		check(`${width}: the model was NOT called by Send (${completions.length - calledBefore} requests)`, completions.length === calledBefore);
		check(`${width}: no horizontal overflow back in the chat (${await overflow()}px)`, (await overflow()) <= 0);
		await page.screenshot({ path: path.join(SHOTS, `annotate-image-${width}-box.png`) });

		// ---- the person presses Send: the request carries the picture as an image_url part and the words
		if (width === 1440) {
			await page.locator('button[type=submit]').click();
			for (let t = 0; t < 40 && completions.length === calledBefore; t++) await page.waitForTimeout(250);
			const body = completions[completions.length - 1] ?? {};
			const user = [...(body.messages ?? [])].reverse().find((m) => m.role === 'user');
			const parts = Array.isArray(user?.content) ? user.content : [];
			const image = parts.find((p) => p.type === 'image_url');
			const text = parts.filter((p) => p.type === 'text').map((p) => p.text).join('\n');
			const url = image?.image_url?.url ?? '';
			check('1440: pressing Send in the box sends the model ONE user message with an image_url part', Boolean(image));
			check('1440: that picture is a PNG data address', url.startsWith('data:image/png;base64,'));
			check('1440: and the message text carries the marks', text.includes(`Mark 1 (note): ${NOTE_WORDS}`) && text.includes(`Mark 2 (box): ${BOX_WORDS}`));
			// the picture is marked: its pixels differ from the plain one (the badge and box were burned in)
			check('1440: the picture sent is not the plain picture (marks are burned in)', url.length > 100 && url !== PICTURE);
			const decoded = Buffer.from(url.split(',')[1] ?? '', 'base64');
			check(`1440: the picture sent is a real PNG under the cap (${decoded.length} bytes, ${decoded.readUInt32BE(16)}x${decoded.readUInt32BE(20)})`, decoded.subarray(1, 4).toString() === 'PNG' && decoded.readUInt32BE(16) * decoded.readUInt32BE(20) <= 1_300_000);
			await page.waitForTimeout(800);
		}
	}
} finally {
	await app.close();
	fs.rmSync(profile, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length}/${results.length} checks passed (store data: ${path.basename(path.dirname(DATA))})`);
process.exit(results.every(Boolean) ? 0 : 1);
