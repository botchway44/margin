// The Context tab (C-176), in the REAL Electron app on a THROWAWAY stack (helpers/stack-scripted.mjs: its own store, data folder, ports and a fake
// loaded model; never :8123 / :8124 / ~/.margin). Build the page first (cd ui/apps/chat && npm run build).
// The model server's tokenizer is answered by page.route (one token per 4 characters, so the counts are known) and the model's reply is scripted.
// At 1440, 1024, 768 and 390: click the gauge by the message box -> the Context tab (or, on a phone, the drawer) shows the rows; they add up to the
// window (data-tokens), the parts to the headline total; the auto-compact picker changes the SAME saved setting (read back from the store);
// no horizontal overflow; the surface is opaque; touch targets are 44px at 390; nothing amber.
// Also (1440): the folder's branch and instruction files show; a tokenizer that fails gives rows marked "about"; nothing is counted while a reply is
// being written, and the tab is counted again after it.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack-scripted.mjs';
import { setViewport } from './helpers/window.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const post = (p, body) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const get = async (p) => (await fetch(STORE + p)).json();
const results = [];
const check = (name, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', name));
const id = () => crypto.randomUUID();
const SHOTS = process.env.CONTEXT_SHOTS || os.tmpdir();

// one token per 4 characters, so every expected number below is plain arithmetic
const tokensOf = (text) => Math.ceil(text.length / 4);
let tokenizeCalls = 0;
let tokenizerWorks = true;

// a chat shaped like a real one: a root, a user message, an assistant answer with the server's timings (the gauge reads them)
const convId = id();
const USER = 'Explain how tides work. '.repeat(40);
const ANSWER = 'Tides come from the pull of the moon and the sun on the sea. '.repeat(40);
const REAL_PROMPT = 3000; // what the server says the last request held (prompt_n); the answer adds predicted_n
const REAL_ANSWER = 600;
const root = { id: id(), convId, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 5000 };
const user = { id: id(), convId, role: 'user', type: 'text', content: USER, extra: [], parent: root.id, children: [], timestamp: Date.now() - 4000 };
const answer = { id: id(), convId, role: 'assistant', type: 'text', content: ANSWER, extra: [], parent: user.id, children: [], model: 'scripted', timings: { prompt_n: REAL_PROMPT, cache_n: 0, predicted_n: REAL_ANSWER, predicted_ms: 1000, prompt_ms: 100 }, timestamp: Date.now() - 3000 };
root.children = [user.id];
user.children = [answer.id];
await post('/api/conversations/put', { docs: [{ id: convId, name: 'zz-context-tab-test', lastModified: Date.now(), currNode: answer.id }] });
await post('/api/messages/put', { docs: [root, user, answer] });

// a folder with a git branch and a project instructions file, built at run time
const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'ctx-proj-'));
fs.mkdirSync(path.join(proj, '.git'));
fs.writeFileSync(path.join(proj, '.git', 'HEAD'), 'ref: refs/heads/feature/ctx-demo\n');
fs.writeFileSync(path.join(proj, 'AGENTS.md'), 'Run the tests before you finish.\n');
fs.writeFileSync(path.join(proj, 'README.md'), '# Demo\n');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
const chunk = (obj) => `data: ${JSON.stringify({ id: 'chatcmpl-scripted', object: 'chat.completion.chunk', model: 'scripted', ...obj })}\n\n`;
let replyDelayMs = 0;

try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	// the desktop app opens a folder (it resets whatever the store had when it starts, so it is set through the app, as a person's pick would be)
	await app.evaluate((_e, p) => global.__desktop.setWorkspace(p), proj);
	await page.waitForTimeout(3000);

	// the model server's tokenizer, and a chat template that renders the tools (so the tool count is exact)
	await page.route('**/tokenize', async (route) => {
		tokenizeCalls++;
		if (!tokenizerWorks) return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"down"}' });
		const body = JSON.parse(route.request().postData() || '{}');
		const n = tokensOf(String(body.content ?? ''));
		await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ tokens: Array.from({ length: n }, (_, i) => i) }) });
	});
	await page.route('**/apply-template', (route) => {
		const body = JSON.parse(route.request().postData() || '{}');
		// a template that renders the tools (400 characters, 100 tokens, more with them) and wraps every message in 40 characters of markers
		const msgs = Array.isArray(body.messages) ? body.messages : [];
		const text = msgs.map((m) => `<|m|>${typeof m.content === 'string' ? m.content : JSON.stringify(m.content)}`).join('');
		return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ prompt: text + 'x'.repeat(Array.isArray(body.tools) && body.tools.length > 0 ? 400 : 0) }) });
	});
	await page.route('**/v1/chat/completions', async (route) => {
		const req = route.request();
		if (req.method() !== 'POST') return route.continue();
		let body = {};
		try { body = JSON.parse(req.postData() || '{}'); } catch { /* not json */ }
		if (body.n_predict === 0) return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
		await new Promise((r) => setTimeout(r, replyDelayMs));
		await route.fulfill({
			status: 200,
			headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
			body: chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: 'pong' }, finish_reason: null }] }) + chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 3700, completion_tokens: 4, total_tokens: 3704 }, timings: { prompt_n: 3700, predicted_n: 4, prompt_ms: 10, predicted_ms: 10 } }) + 'data: [DONE]\n\n'
		});
	});

	const open = async (width, height) => {
		await setViewport(app, page, width, height, 600);
		await page.evaluate((hash) => { location.hash = hash; location.reload(); }, `#/chat/${convId}`);
		await page.waitForTimeout(4000);
		await page.waitForSelector('[data-testid="context-gauge"], [aria-label="Context usage"]', { timeout: 30000 });
		await page.waitForTimeout(1500);
	};
	const rowsOf = async () => page.$$eval('[data-testid^="context-row-"][data-tokens]', (els) => els.map((e) => ({ key: e.getAttribute('data-testid').replace('context-row-', ''), tokens: Number(e.getAttribute('data-tokens')), exact: e.getAttribute('data-exact') === 'true' })));
	const sum = (rows, skip = []) => rows.filter((r) => !skip.includes(r.key)).reduce((n, r) => n + r.tokens, 0);
	const prefs = async () => JSON.stringify(await get('/api/prefs'));
	const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

	for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [390, 844]]) {
		console.log(`--- ${width} x ${height}`);
		await open(width, height);
		const gauge = page.locator('[aria-label="Context usage"]:visible').first();
		await gauge.click();
		await page.waitForSelector('[data-testid="context-view"]', { timeout: 15000 });
		await page.waitForSelector('[data-testid="context-rows"]', { timeout: 30000 });
		await page.waitForTimeout(800);
		const inDrawer = (await page.getByTestId('context-drawer').count()) > 0;
		const surface = page.getByTestId(inDrawer ? 'context-drawer' : 'side-context');
		check(`${width}: the gauge opened ${inDrawer ? 'the drawer' : 'the side panel on its Context tab'}`, inDrawer ? width <= 768 : (await page.getByTestId('side-tab-context').getAttribute('aria-selected')) === 'true');

		const rows = await rowsOf();
		const used = sum(rows, ['answer', 'free']);
		const total = 32768;
		const keys = rows.map((r) => r.key);
		console.log('        rows:', rows.map((r) => `${r.key}=${r.tokens}`).join(' '));
		check(`${width}: it lists the parts of the prompt (system prompt, messages, formatting) and the room`, ['system', 'messages', 'formatting', 'answer', 'free'].every((k) => keys.includes(k)));
		const fmt = rows.find((r) => r.key === 'formatting');
		check(`${width}: Formatting is the template's own markers around the next request (a few tokens, exact), not the last reply's size minus the parts (${fmt?.tokens})`, Boolean(fmt) && fmt.tokens > 0 && fmt.tokens < 100 && fmt.exact && used !== REAL_PROMPT + REAL_ANSWER);
		check(`${width}: every row together adds up to the window (${total})`, sum(rows) === total);
		check(`${width}: the headline says the next request's size, ${Math.round((used / total) * 100)}% used`, (await page.getByTestId('context-percent').textContent())?.trim() === `${Math.round((used / total) * 100)}%`);
		const messages = rows.find((r) => r.key === 'messages');
		check(`${width}: Messages is the count of the two stored messages from the tokenizer (${tokensOf(USER) + tokensOf(ANSWER)})`, messages?.tokens === tokensOf(USER) + tokensOf(ANSWER) && messages.exact);
		check(`${width}: the tool list is counted exactly through the template (100 tokens)`, rows.find((r) => r.key === 'tools')?.tokens === 100 && rows.find((r) => r.key === 'tools').exact);

		// the surface is solid, nothing is amber
		// the first ancestor that paints a background is the surface the content sits on
		const alpha = await surface.evaluate((el) => { for (let n = el; n; n = n.parentElement) { const m = getComputedStyle(n).backgroundColor.match(/[\d.]+/g) ?? []; const a = m.length === 4 ? Number(m[3]) : m.length === 3 ? 1 : 0; if (a > 0) return a; } return 0; });
		check(`${width}: the surface is opaque (alpha ${alpha})`, alpha === 1);
		const html = await page.getByTestId('context-view').evaluate((el) => el.outerHTML);
		check(`${width}: nothing in it is amber or "warning"`, !/warning|amber/i.test(html));
		check(`${width}: no horizontal overflow (${await overflow()}px)`, (await overflow()) <= 0);
		const box = await page.getByTestId('context-view').boundingBox();
		check(`${width}: the view fits in the window (right edge ${Math.round((box?.x ?? 0) + (box?.width ?? 0))} <= ${width})`, (box?.x ?? 0) + (box?.width ?? 0) <= width + 1);

		// the picker writes the one saved setting
		const sixty = page.getByTestId('auto-compact-60');
		const eighty = page.getByTestId('auto-compact-80');
		if (width <= 768) {
			const targets = await Promise.all([sixty, page.getByTestId('auto-compact-70'), eighty, page.getByTestId('auto-compact-off')].map((l) => l.boundingBox()));
			check(`${width}: the picker's tap targets are at least 44px tall`, targets.every((b) => b && b.height >= 43.5));
		}
		await eighty.click();
		await page.waitForTimeout(1200);
		check(`${width}: choosing 80% is kept in the store as the same setting (compactionAutoAt 80)`, /compactionAutoAt[^,]*80/.test((await prefs()).replace(/\\"/g, '"')));
		check(`${width}: and the picker shows it chosen`, (await eighty.getAttribute('aria-checked')) === 'true');
		const at = await page.getByTestId('context-auto-at').textContent();
		check(`${width}: the line under it names where it compacts (80% of ${total} = 26.2K): "${at?.trim()}"`, /26\.2K/.test(at ?? ''));
		await page.getByTestId('auto-compact-off').click();
		await page.waitForTimeout(1200);
		check(`${width}: Off switches the same setting off (compactionAuto false) and the "compacts when" line goes`, /"compactionAuto"\s*:\s*false/.test((await prefs()).replace(/\\"/g, '"')) && (await page.getByTestId('context-auto-at').count()) === 0);
		check(`${width}: with Off, one plain line says the chat can overflow the window`, /can grow past the window/.test((await page.getByTestId('context-auto-off').textContent()) ?? ''));
		await page.getByTestId('auto-compact-70').click();
		await page.waitForTimeout(1200);
		check(`${width}: 70% puts it back on`, (await page.getByTestId('auto-compact-70').getAttribute('aria-checked')) === 'true' && (await page.getByTestId('context-auto-at').count()) === 1);

		if (width === 1440) {
			await page.screenshot({ path: path.join(SHOTS, 'context-1440.png') });
			check('1440: the folder shows with its git branch (feature/ctx-demo)', (await page.getByTestId('context-branch').textContent())?.trim() === 'feature/ctx-demo');
			check('1440: the instruction files the model got are named (AGENTS.md, README.md)', /AGENTS\.md, README\.md/.test((await page.getByTestId('context-instructions').textContent()) ?? ''));
			const folderRow = rows.find((r) => r.key === 'folder');
			check('1440: the folder description has its own row, counted', Boolean(folderRow && folderRow.tokens > 0));
		}
		if (width === 390) await page.screenshot({ path: path.join(SHOTS, 'context-390.png') });
		if (inDrawer) await page.keyboard.press('Escape');
	}

	// leaving the chat: the open Context tab on Home asks for a chat instead of showing the last chat's rows
	console.log('--- Home (1440)');
	await open(1440, 900);
	await page.locator('[aria-label="Context usage"]:visible').first().click();
	await page.waitForSelector('[data-testid="context-rows"]', { timeout: 30000 });
	await page.evaluate(() => { location.hash = '#/home'; });
	await page.waitForTimeout(2500);
	// the side panel is only drawn on a chat's page, so on Home the old chat's rows are gone: either no Context view, or one asking for a chat
	check('on Home no rows of the chat just left are shown', (await page.getByTestId('context-rows').count()) === 0 && ((await page.getByTestId('context-view').count()) === 0 || (await page.getByTestId('context-no-chat').count()) === 1));

	// a tokenizer that does not answer: every count is an estimate, and the rows say so
	console.log('--- the tokenizer is down (1440)');
	tokenizerWorks = false;
	await open(1440, 900);
	await page.locator('[aria-label="Context usage"]:visible').first().click();
	await page.waitForSelector('[data-testid="context-rows"]', { timeout: 30000 });
	await page.waitForTimeout(800);
	const rough = await rowsOf();
	check('a tokenizer that fails gives estimated rows, marked "about"', rough.filter((r) => !['answer', 'free', 'formatting'].includes(r.key)).every((r) => r.exact === false) && (await page.getByTestId('context-row-messages-tokens').textContent())?.includes('about'));
	check('the rows still add up to the window with estimates', sum(rough) === 32768);
	tokenizerWorks = true;

	// nothing is counted while a reply is being written; the tab is counted again after it
	console.log('--- counting stops while a reply streams (1440)');
	await open(1440, 900);
	await page.locator('[aria-label="Context usage"]:visible').first().click();
	await page.waitForSelector('[data-testid="context-rows"]', { timeout: 30000 });
	await page.waitForTimeout(1000);
	replyDelayMs = 4000;
	const before = tokenizeCalls;
	const box = page.getByRole('textbox');
	await box.click();
	await box.fill('Reply with only the word pong.');
	await page.keyboard.press('Enter');
	await page.waitForTimeout(1800); // the reply is held for 4 s: the chat is busy now
	const during = tokenizeCalls;
	check(`while the reply is being written the tokenizer is not asked (${during - before} calls)`, during === before);
	await page.waitForFunction(() => document.body.innerText.includes('pong'), null, { timeout: 30000 });
	await page.waitForTimeout(2500);
	check(`after the reply the tab counts again (${tokenizeCalls - during} calls)`, tokenizeCalls > during);
	const after = await rowsOf();
	check('and the rows still add up to the window', sum(after) === 32768);
} finally {
	await app.close();
	await post('/api/messages/delete-where', { field: 'convId', op: 'eq', value: convId });
	await post('/api/conversations/delete', { ids: [convId] });
	for (const d of [proj, profile]) fs.rmSync(d, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length}/${results.length} checks passed`, DATA ? '' : '');
process.exit(results.every(Boolean) ? 0 : 1);
