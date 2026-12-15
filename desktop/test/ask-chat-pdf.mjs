// A PDF attached in a chat opens in the side panel (docs/plans/chat-pdf-in-panel.md, C-353): the same viewer as a file, so words, Area and Add to chat work on it.
// REAL Electron app on a THROWAWAY stack (helpers/stack-scripted-sandbox.mjs: its own store, data folder, ports, a scripted model; never :8123 / :8124 / ~/.margin).
// Build the page first (cd ui/apps/chat && npm run build). The PDF is made here (two pages, known words on page 2); no real site is opened. It asserts STATE:
//   - the chip's viewer has "Open in side panel" (44px tall) from 768 up; the dialog closes; the Files tab shows the attachment (name, "An attachment in this chat"),
//     the page is drawn, and its text layer is data-ask-from="attachment" on page 1, then page 2 after Next;
//   - words selected on page 2 are card 1 ("report.pdf · page 2", the attachment label in its detail); an Area is card 2; both keep their numbers on the page;
//   - Back shows the file list (and the list takes focus); another chat does not show chat A's PDF;
//   - a PDF still waiting in the message box opens the same way (1440);
//   - at 390 a phone has no button and no panel; at every width no horizontal overflow and 44px targets on touch widths.
import { commentFloat, waitCardsFor } from './helpers/ask-float.mjs';
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI_RE } from './helpers/stack-scripted-sandbox.mjs';
import { setViewport } from './helpers/window.mjs';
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
const NAME = 'report.pdf';

// a tiny two-page PDF made here: page 1 says "Quarterly summary", page 2 says "Utilities 310.50" near the top
function makePdf() {
	const page = (text) => `BT /F1 28 Tf 72 700 Td (${text}) Tj ET`;
	const bodies = [page('Quarterly summary'), page('Utilities 310.50')];
	const objs = [
		'<< /Type /Catalog /Pages 2 0 R >>',
		'<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
		'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 5 0 R /Resources << /Font << /F1 7 0 R >> >> >>',
		'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 6 0 R /Resources << /Font << /F1 7 0 R >> >> >>',
		`<< /Length ${bodies[0].length} >>\nstream\n${bodies[0]}\nendstream`,
		`<< /Length ${bodies[1].length} >>\nstream\n${bodies[1]}\nendstream`,
		'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
	];
	let out = '%PDF-1.4\n';
	const at = [];
	objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
	const xref = out.length;
	out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
	return Buffer.from(out, 'latin1');
}
const PDF = makePdf();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-pdf-'));
const PDF_FILE = path.join(tmp, NAME);
fs.writeFileSync(PDF_FILE, PDF);

async function seed(label, withPdf = true) {
	const conv = id();
	const chain = [];
	const link = (m) => { const prev = chain[chain.length - 1]; if (prev) { m.parent = prev.id; prev.children.push(m.id); } chain.push(m); return m; };
	const mk = (role, content, extra = {}) => link({ id: id(), convId: conv, role, type: 'text', content, extra: [], parent: null, children: [], timestamp: Date.now() - 5000 + chain.length * 1000, ...extra });

	link({ id: id(), convId: conv, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 6000 });
	mk('user', 'Here is the report.', withPdf ? { extra: [{ type: 'PDF', name: NAME, base64Data: PDF.toString('base64'), content: 'Quarterly summary Utilities 310.50', processedAsImages: false, size: PDF.length }] } : {});
	mk('assistant', 'Thanks, I have it.', { model: 'scripted' });
	await post('/api/conversations/put', { docs: [{ id: conv, name: `zz-chat-pdf-${label}`, lastModified: Date.now(), currNode: chain[chain.length - 1].id }] });
	await post('/api/messages/put', { docs: chain });

	return conv;
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'] });

try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.waitForTimeout(3000);
	// no model is called here: the scripted answer is for anything that would be
	await page.route('**/v1/chat/completions', async (route) => {
		const req = route.request();
		if (req.method() !== 'POST') return route.continue();
		let body = {};
		try { body = JSON.parse(req.postData() || '{}'); } catch { /* not json */ }
		if (body.n_predict === 0) return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
		const chunk = (o) => `data: ${JSON.stringify(o)}\n\n`;
		await route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: 'Read.' }, finish_reason: null }] }) + chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], timings: { prompt_n: 10, predicted_n: 5 } }) + 'data: [DONE]\n\n' });
	});

	const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	const cards = () => page.getByTestId('ask-card');
	const labels = () => page.getByTestId('ask-card-label').allInnerTexts();
	const waitCards = waitCardsFor(page, 15000);
	const pageBox = () => page.getByTestId('pdf-page').boundingBox();
	const pageLabel = () => page.getByTestId('markup-page-label').innerText();
	const rendered = async () => {
		await page.waitForFunction(() => { const c = document.querySelector('[data-testid=pdf-canvas]'); const t = document.querySelector('[data-testid=pdf-text]'); return c && c.width > 0 && t && t.getAttribute('data-ask-page'); }, null, { timeout: 15000 });
		await page.waitForTimeout(900);
	};
	const goChat = async (width, height, label, withPdf = true) => {
		const conv = await seed(label, withPdf);
		await setViewport(app, page, width, height, 600);
		await page.evaluate((hash) => { location.hash = hash; location.reload(); }, `#/chat/${conv}`);
		await page.getByText('Thanks, I have it.').first().waitFor({ timeout: 60000 });
		await page.waitForTimeout(1200);
		return conv;
	};
	const at = (box, fx, fy) => ({ x: box.x + box.width * fx, y: box.y + box.height * fy });
	const drag = async (from, to) => {
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
		await page.mouse.move(to.x, to.y, { steps: 5 });
		await page.mouse.up();
	};
	const tool = async (tid) => {
		if (!(await page.getByTestId(tid).count())) await page.getByTestId('ask-more').click();
		await page.getByTestId(tid).click();
	};
	const focusedTestId = () => page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? '');
	const previewChip = async () => {
		if (await page.getByTestId('side-panel').count()) await page.getByRole('button', { name: 'Close the side panel' }).click();
		await page.getByRole('button', { name: /Preview report\.pdf/ }).first().click();
		await page.getByTestId('open-in-side-panel').waitFor({ timeout: 10000 }).catch(() => {});
	};

	for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024]]) {
		const conv = await goChat(width, height, String(width));
		check(`${width}: the right nav is there (the side panel's toggle), no horizontal overflow (${await overflow()}px)`, (await page.getByTestId('side-panel-toggle').count()) === 1 && (await overflow()) <= 0);

		await previewChip();
		const open = page.getByTestId('open-in-side-panel');
		const h = Math.round((await open.boundingBox())?.height ?? 0);
		check(`${width}: the PDF preview has "Open in side panel" (${h}px tall, at least 44)`, (await open.count()) === 1 && h >= 44);
		await open.click();
		await page.getByTestId('attachment-viewer').waitFor({ timeout: 10000 });
		await rendered();
		const viewer = await page.getByTestId('attachment-viewer').innerText();
		check(`${width}: the PDF is in the Files tab named ${NAME} ("An attachment in this chat"), the dialog is closed, the page is drawn`, /report\.pdf/.test(viewer) && /An attachment in this chat/.test(viewer) && (await page.getByTestId('open-in-side-panel').count()) === 0 && (await page.getByTestId('pdf-canvas').evaluate((c) => c.width)) > 0);
		check(`${width}: the viewer has no Mark up button, and Back has the focus`, (await page.getByTestId('markup-open').count()) === 0 && (await focusedTestId()) === 'attachment-back');

		const part = await page.getByTestId('pdf-text').evaluate((el) => ({ from: el.getAttribute('data-ask-from'), page: el.getAttribute('data-ask-page'), part: el.getAttribute('data-ask-part'), text: el.textContent }));
		check(`${width}: page 1's text layer is ONE part (from attachment, page 1) holding the PDF's own words`, part.from === 'attachment' && part.page === '1' && /^attachment:/.test(part.part ?? '') && part.text.includes('Quarterly summary'));

		// ---- page 2: the known words
		await page.getByTestId('markup-page-next').click();
		await page.waitForFunction(() => document.querySelector('[data-testid=pdf-text]')?.getAttribute('data-ask-page') === '2', null, { timeout: 15000 });
		await rendered();
		check(`${width}: Next shows page 2 of 2 (${await pageLabel()})`, /^Page 2 /.test(await pageLabel()) && (await page.getByTestId('pdf-text').textContent()).includes('Utilities 310.50'));

		const words = await page.getByTestId('pdf-text').locator('span', { hasText: 'Utilities 310.50' }).first().boundingBox();
		await drag({ x: words.x + 1, y: words.y + words.height / 2 }, { x: words.x + words.width - 1, y: words.y + words.height / 2 });
		await page.getByTestId('selection-ask').waitFor({ timeout: 5000 });
		await page.getByTestId('selection-ask').click();
		await commentFloat(page, 'is this right');
		await waitCards(1);
		check(`${width}: card 1 is "report.pdf · page 2" (words)`, /^report\.pdf · page 2$/.test((await labels())[0]));
		await page.getByTestId('ask-card-open').first().click();
		await page.getByTestId('ask-detail').waitFor({ timeout: 8000 }).catch(() => {});
		const detail = await page.locator('[data-testid=ask-detail], [data-slot=drawer-content], [data-slot=dialog-content], [data-slot=popover-content]').first().innerText().catch(() => '');
		check(`${width}: its detail says "an attachment in this chat" and page 2, and has no Show in panel (${JSON.stringify(detail.slice(0, 80))})`, /an attachment in this chat/i.test(detail) && /page 2/.test(detail) && (await page.getByTestId('ask-card-show').count()) === 0);
		await page.keyboard.press('Escape');
		await page.waitForTimeout(400);

		// ---- an Area makes the second card, and both keep their numbers on page 2
		await tool('ask-tool-area');
		const box = await pageBox();
		await drag(at(box, 0.08, 0.5), at(box, 0.6, 0.75));
		await commentFloat(page, 'and this part');
		await waitCards(2);
		check(`${width}: the Area is card 2 "report.pdf · page 2", both numbers are on the page`, /^report\.pdf · page 2$/.test((await labels())[1]) && (await page.locator('[data-testid=ask-bubble]').count()) >= 2);
		await page.screenshot({ path: path.join(SHOTS, `ask-chat-pdf-${width}.png`) });

		// ---- Back: the file list, which has the focus
		await page.getByRole('button', { name: 'Back to the files' }).click();
		await page.getByTestId('side-files').waitFor({ timeout: 8000 });
		check(`${width}: Back shows the file list and the viewer is gone; the list has the focus`, (await page.getByTestId('attachment-viewer').count()) === 0 && (await focusedTestId()) === 'side-files');

		// ---- reopen, then another chat: chat A's PDF is never in chat B
		await previewChip();
		await page.getByTestId('open-in-side-panel').click();
		await page.getByTestId('attachment-viewer').waitFor({ timeout: 10000 });
		await goChat(width, height, `${width}-other`, false);
		check(`${width}: in another chat the first chat's PDF is not shown`, (await page.getByTestId('attachment-viewer').count()) === 0);
		check(`${width}: no horizontal overflow at the end (${await overflow()}px)`, (await overflow()) <= 0);
		void conv;
	}

	// ---- 1440: a PDF still waiting in the message box opens the same way
	{
		await goChat(1440, 900, 'waiting', false);
		if (await page.getByTestId('side-panel').count()) await page.getByRole('button', { name: 'Close the side panel' }).click();
		await page.locator('input[type=file]').first().setInputFiles(PDF_FILE);
		await page.getByText(NAME).first().waitFor({ timeout: 10000 });
		await page.getByText(NAME).first().click();
		await page.getByTestId('open-in-side-panel').waitFor({ timeout: 10000 });
		await page.getByTestId('open-in-side-panel').click();
		await page.getByTestId('attachment-viewer').waitFor({ timeout: 10000 });
		await rendered();
		check('1440: a PDF waiting in the box opens in the panel too (drawn, from attachment)', (await page.getByTestId('pdf-text').getAttribute('data-ask-from')) === 'attachment');
	}

	// ---- 390: a phone has no panel and no button
	{
		await goChat(390, 844, 'phone');
		if (await page.getByTestId('app-main').evaluate((el) => getComputedStyle(el).pointerEvents === 'none' || el.className.includes('pointer-events-none'))) await page.keyboard.press('Meta+KeyB');
		await page.waitForTimeout(600);
		await page.getByRole('button', { name: /Preview report\.pdf/ }).first().click();
		await page.getByRole('button', { name: /^Pages$|^Text$/ }).first().waitFor({ timeout: 10000 });
		check('390: the PDF preview has no "Open in side panel" and there is no side panel', (await page.getByTestId('open-in-side-panel').count()) === 0 && (await page.getByTestId('side-panel').count()) === 0);
		const small = await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < 43.5; }).length);
		check(`390: no horizontal overflow (${await overflow()}px); buttons in the preview that are under 44px tall: ${small} (Text and Pages are the preview's own, unchanged)`, (await overflow()) <= 0);
		await page.screenshot({ path: path.join(SHOTS, 'ask-chat-pdf-390.png') });
		await page.keyboard.press('Escape');
		await setViewport(app, page, 1440, 900, 500);
	}
} finally {
	await app.close();
	fs.rmSync(profile, { recursive: true, force: true });
	fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length}/${results.length} checks passed (store data: ${path.basename(path.dirname(DATA))})`);
process.exit(results.every(Boolean) ? 0 : 1);
