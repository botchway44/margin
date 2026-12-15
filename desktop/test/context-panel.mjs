// The Context tab (C-176), in the REAL Electron app on a THROWAWAY stack (helpers/stack-scripted.mjs: its own store, data folder, ports and a fake
// loaded model; never :8123 / :8124 / ~/.margin). Build the page first (cd ui/apps/chat && npm run build).
// The model server's tokenizer is answered by page.route (one token per 4 characters, so the counts are known) and the model's reply is scripted.
// At 1440, 1024, 768 and 390: click the gauge by the message box -> the Context tab (or, on a phone, the drawer) shows the rows; they add up to the
// window (data-tokens), the parts to the headline total; the auto-compact picker changes the SAME saved setting (read back from the store);
// no horizontal overflow; the surface is opaque; touch targets are 44px at 390; nothing amber.
// C3/C4 (all four widths): the Memory row is one button that opens its own screen (scope rows with sizes, the read budget, no accordion); a scope opens
// its files; a file with a Memory page opens that page and Back returns; the drawer closes on that. A second chat (a compaction that recorded 21K -> 4K,
// then eight steps with big tool results): "Next to drop" opens a names-and-sizes screen with no text of any message, "Last compacted" says when and both
// numbers, the stored-parts row goes to the Memory page; an old compaction without numbers shows only its time.
// Also (1440): the folder's branch and instruction files show; a tokenizer that fails gives rows marked "about"; nothing is counted while a reply is
// being written, and the tab is counted again after it.
import { electron } from './helpers/launch.mjs';
import { activeTab } from './helpers/panel.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack-scripted.mjs';
import { fetchPageToken } from './helpers/page-token.mjs';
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
// a folder with a git branch and a project instructions file, built at run time
const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'ctx-proj-'));
fs.mkdirSync(path.join(proj, '.git'));
fs.writeFileSync(path.join(proj, '.git', 'HEAD'), 'ref: refs/heads/feature/ctx-demo\n');
fs.writeFileSync(path.join(proj, 'AGENTS.md'), 'Run the tests before you finish.\n');
fs.writeFileSync(path.join(proj, 'README.md'), '# Demo\n');
// the folder belongs to the first chat's PROJECT (a chat has no folder of its own any more: workspaces/<ws>/, folders attached at the "always" level)
const WS = 'ctxproj';

fs.mkdirSync(path.join(DATA, 'workspaces', WS), { recursive: true });
fs.writeFileSync(path.join(DATA, 'workspaces', WS, 'workspace.json'), JSON.stringify({ id: WS, name: 'Context project', project: true, created: 1, colour: null }, null, 1) + '\n');

const root = { id: id(), convId, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 5000 };
const user = { id: id(), convId, role: 'user', type: 'text', content: USER, extra: [], parent: root.id, children: [], timestamp: Date.now() - 4000 };
const answer = { id: id(), convId, role: 'assistant', type: 'text', content: ANSWER, extra: [], parent: user.id, children: [], model: 'scripted', timings: { prompt_n: REAL_PROMPT, cache_n: 0, predicted_n: REAL_ANSWER, predicted_ms: 1000, prompt_ms: 100 }, timestamp: Date.now() - 3000 };
root.children = [user.id];
user.children = [answer.id];
await post('/api/conversations/put', { docs: [{ id: convId, name: 'zz-context-tab-test', lastModified: Date.now(), currNode: answer.id, workspaceId: WS }] });
const attached = await fetch(STORE + '/api/workspaces/attach', { method: 'POST', headers: { 'content-type': 'application/json', 'x-margin-ui': await fetchPageToken(STORE, UI) }, body: JSON.stringify({ id: WS, path: proj, access: 'always' }) });

if (!attached.ok) throw new Error(`could not attach the folder: ${attached.status}`);
await post('/api/messages/put', { docs: [root, user, answer] });

// the notes the model is given: yours (me/) and this chat's own (written into the throwaway data folder, as the store reads them)
const writeNote = (rel, text) => { const p = path.join(DATA, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
writeNote('me/rules.md', 'Keep answers short.\nCall me Kofi.\n');
writeNote('me/progress.md', 'Learning how tides work.\n');
writeNote(`chats/${convId}/rules.md`, 'Explain with a picture first.\n');

// a second chat: an earlier compaction that recorded 21000 -> 4000 tokens, then eight steps; the first two carry big tool results
const convId2 = id();
const MARK = 'FILE-BODY-MARKER-must-never-show';
const chain = [];
const link = (m) => { const prev = chain[chain.length - 1]; if (prev) { m.parent = prev.id; prev.children.push(m.id); } chain.push(m); return m; };
const mk = (role, content, extra = {}) => link({ id: id(), convId: convId2, role, type: 'text', content, extra: [], parent: null, children: [], timestamp: Date.now() - 100000 + chain.length * 1000, ...extra });
link({ id: id(), convId: convId2, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 200000 });
mk('user', 'An old question.');
mk('assistant', 'An old answer.');
const compactionNode = mk('assistant', 'Earlier we looked at tides.', { type: 'compaction', kept: 0, contextBefore: 21000, contextAfter: 4000, contextApproximate: false, manifest: 'Stored parts you can open:\n- n1 Tides (the folder is {dir})' });
const BIG = [[`${MARK} `.repeat(900), 'read_file'], [`${MARK} `.repeat(400), 'grep_search']];
for (let i = 0; i < 8; i++) {
	mk('user', `Question ${i}. `.repeat(10));
	const tool = BIG[i] ? BIG[i][1] : 'read_file';
	const callId = `call-${i}`;
	mk('assistant', `Looking at it ${i}.`, { toolCalls: JSON.stringify([{ id: callId, type: 'function', function: { name: tool, arguments: '{}' } }]) });
	mk('tool', BIG[i] ? BIG[i][0] : `short result ${i} `.repeat(20), { toolCallId: callId });
	mk('assistant', `Answer ${i}. `.repeat(12), { timings: { prompt_n: 2000, cache_n: 0, predicted_n: 100, predicted_ms: 100, prompt_ms: 100 } });
}
await post('/api/conversations/put', { docs: [{ id: convId2, name: 'zz-context-tab-test-2', lastModified: Date.now(), currNode: chain[chain.length - 1].id }] });
await post('/api/messages/put', { docs: chain });

// a third chat: an OLD compaction that recorded no numbers (only its time)
const convId3 = id();
const r3 = { id: id(), convId: convId3, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 9000 };
const c3 = { id: id(), convId: convId3, role: 'assistant', type: 'compaction', content: 'Old summary.', kept: 2, extra: [], parent: r3.id, children: [], timestamp: Date.now() - 8000 };
const u3 = { id: id(), convId: convId3, role: 'user', type: 'text', content: 'A question after it.', extra: [], parent: c3.id, children: [], timestamp: Date.now() - 7000 };
const a3 = { id: id(), convId: convId3, role: 'assistant', type: 'text', content: 'An answer.', extra: [], parent: u3.id, children: [], model: 'scripted', timings: { prompt_n: 900, cache_n: 0, predicted_n: 20, predicted_ms: 10, prompt_ms: 10 }, timestamp: Date.now() - 6000 };
r3.children = [c3.id];
c3.children = [u3.id];
u3.children = [a3.id];
await post('/api/conversations/put', { docs: [{ id: convId3, name: 'zz-context-tab-test-3', lastModified: Date.now(), currNode: a3.id }] });
await post('/api/messages/put', { docs: [r3, c3, u3, a3] });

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

	const open = async (width, height, chat = convId) => {
		await setViewport(app, page, width, height, 600);
		await page.evaluate((hash) => { location.hash = hash; location.reload(); }, `#/chat/${chat}`);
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
		check(`${width}: the gauge opened ${inDrawer ? 'the drawer' : 'the side panel on its Context tab'}`, inDrawer ? width <= 768 : (await activeTab(page)) === 'context');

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

		// ---- C3: the Memory row opens its own screen (no accordion), a scope opens its files, a file with a page opens that page
		const memRow = page.getByTestId('context-row-memory');
		check(`${width}: the Memory row is one button (not a row with a box inside it)`, (await memRow.evaluate((el) => el.tagName)) === 'BUTTON');
		const tap = async (loc) => (await loc.boundingBox())?.height ?? 0;
		check(`${width}: the Memory row's tap target is at least 44px (${Math.round(await tap(memRow))})`, (await tap(memRow)) >= 43.5);
		await memRow.click();
		await page.getByTestId('context-memory').waitFor({ timeout: 10000 });
		check(`${width}: it opens the Memory screen, with a back arrow, and the list is gone`, (await page.getByTestId('context-back').count()) === 1 && (await page.getByTestId('context-rows').count()) === 0);
		const scopeKeys = await page.$$eval('[data-testid^="context-memory-scope-"][data-tokens]', (els) => els.map((e) => ({ key: e.getAttribute('data-testid').replace('context-memory-scope-', ''), tokens: Number(e.getAttribute('data-tokens')) })));
		check(`${width}: one row per scope with its size: your notes and this chat's (${scopeKeys.map((k) => `${k.key}=${k.tokens}`).join(' ')})`, scopeKeys.some((k) => k.key === 'me' && k.tokens > 0) && scopeKeys.some((k) => k.key === 'chat' && k.tokens > 0));
		check(`${width}: the read budget line says it from the budget's own limits`, (await page.getByTestId('context-memory-budget').textContent())?.trim() === 'Notes read 0 of 2 this run. Exact-words lookups 0 of 1.');
		check(`${width}: no stored part opened yet, and the screen says so`, (await page.getByTestId('context-memory-opened-none').count()) === 1);
		const targets = await page.$$eval('[data-testid^="context-memory-scope-"][data-tokens], [data-testid="context-back"]', (els) => els.map((e) => e.getBoundingClientRect().height));
		check(`${width}: every row and the back arrow on it is at least 44px tall (${targets.map(Math.round).join(',')})`, targets.every((h) => h >= 43.5));
		check(`${width}: the Memory screen has no horizontal overflow (${await overflow()}px)`, (await overflow()) <= 0);
		const meTokens = scopeKeys.find((k) => k.key === 'me').tokens;
		await page.getByTestId('context-memory-scope-me').click();
		await page.getByTestId('context-memory-scope').waitFor({ timeout: 10000 });
		const fileRows = await page.$$eval('[data-testid^="context-memory-file-"][data-tokens]', (els) => els.map((e) => ({ id: e.getAttribute('data-testid'), tokens: Number(e.getAttribute('data-tokens')) })));
		check(`${width}: your notes open as a list of files whose sizes add up to the scope (${fileRows.map((f) => f.tokens).join('+')} = ${meTokens})`, fileRows.length === 2 && fileRows.reduce((n, f) => n + f.tokens, 0) === meTokens);
		await page.getByTestId('context-back').click();
		check(`${width}: Back from a scope returns to the Memory screen, Back again to the list`, (await page.getByTestId('context-memory').count()) === 1 && (await (async () => { await page.getByTestId('context-back').click(); return page.getByTestId('context-rows').count(); })()) === 1);
		await page.getByTestId('context-row-memory').click();
		await page.getByTestId('context-memory-scope-me').click();
		await page.getByTestId('context-memory-file-me-rules.md').click();
		await page.waitForFunction(() => location.hash.includes('/memory/about/rules'), null, { timeout: 15000 });
		check(`${width}: a file with a Memory page opens that page (${await page.evaluate(() => location.hash)})`, true);
		check(`${width}: ${inDrawer ? 'the drawer closed behind it' : 'the page is the Memory page'}`, (await page.getByTestId('context-drawer').count()) === 0);
		await page.goBack();
		await page.waitForFunction((cid) => location.hash.includes(`/chat/${cid}`), convId, { timeout: 15000 });
		check(`${width}: Back returns to the chat`, true);
		await page.waitForTimeout(1500);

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

	// ---- C4 (and the stored-parts row of C3): a chat with an earlier compaction that recorded its sizes, then eight steps
	for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [390, 844]]) {
		console.log(`--- next to drop, ${width} x ${height}`);
		await open(width, height, convId2);
		await page.locator('[aria-label="Context usage"]:visible').first().click();
		await page.waitForSelector('[data-testid="context-rows"]', { timeout: 30000 });
		await page.waitForTimeout(1200);
		const inDrawer = (await page.getByTestId('context-drawer').count()) > 0;
		const rows = await rowsOf();
		check(`${width}: with a compaction in the chat the rows still add up to the window (${sum(rows)})`, sum(rows) === 32768 && rows.some((r) => r.key === 'summary'));
		const last = (await page.getByTestId('context-last-compacted').textContent())?.trim() ?? '';
		check(`${width}: "Last compacted" says when and both numbers: "${last}"`, /^Last compacted .+, 21K before, 4K after, 0 steps kept as written\.$/.test(last));
		const drop = page.getByTestId('context-next-drop');
		check(`${width}: "Next to drop" is one row, a button of at least 44px (${Math.round((await drop.boundingBox())?.height ?? 0)})`, (await drop.evaluate((el) => el.tagName)) === 'BUTTON' && ((await drop.boundingBox())?.height ?? 0) >= 43.5);
		const dropTokens = Number(await drop.getAttribute('data-tokens'));
		await drop.click();
		await page.getByTestId('context-drop').waitFor({ timeout: 10000 });
		const oldest = await page.$$eval('[data-testid^="context-drop-oldest-"][data-tokens]', (els) => els.map((e) => ({ label: e.querySelector('span span')?.textContent ?? '', tokens: Number(e.getAttribute('data-tokens')) })));
		const biggest = await page.$$eval('[data-testid^="context-drop-big-"][data-tokens]', (els) => els.map((e) => ({ label: e.querySelector('span span')?.textContent ?? '', tokens: Number(e.getAttribute('data-tokens')) })));
		check(`${width}: it lists the oldest messages that would fold (${oldest.map((o) => `${o.label}=${o.tokens}`).join(', ')})`, oldest.length === 5 && oldest[0].label === 'Your message');
		check(`${width}: and the biggest tool results, by the tool's name, biggest first (${biggest.map((b) => `${b.label}=${b.tokens}`).join(', ')})`, biggest.length >= 2 && biggest[0].label === 'read_file' && biggest[1].label === 'grep_search' && biggest[0].tokens > biggest[1].tokens);
		check(`${width}: the biggest result is about what its text costs (${tokensOf(`${MARK} `.repeat(900))})`, Math.abs(biggest[0].tokens - tokensOf(`${MARK} `.repeat(900))) <= 4);
		check(`${width}: the folded total on the first screen is at least the biggest result (${dropTokens})`, dropTokens >= biggest[0].tokens);
		const screenText = (await page.getByTestId('context-drop').innerText()) ?? '';
		check(`${width}: no text of any message is shown, names and sizes only`, !screenText.includes('FILE-BODY') && !/Question \d|Looking at it|short result/.test(screenText));
		check(`${width}: the screen has no horizontal overflow (${await overflow()}px) and its rows are 44px tall`, (await overflow()) <= 0 && (await page.$$eval('[data-testid^="context-drop-"][data-tokens]', (els) => els.every((e) => e.getBoundingClientRect().height >= 43.5))));
		await page.getByTestId('context-back').click();
		check(`${width}: Back returns to the list`, (await page.getByTestId('context-rows').count()) === 1);
		// the list of stored parts the compaction left in the prompt goes to the Memory page for this chat
		await page.getByTestId('context-row-memory').click();
		const tree = page.getByTestId('context-memory-scope-tree');
		check(`${width}: the stored-parts list is a row with its size on the Memory screen`, (await tree.count()) === 1 && Number(await tree.getAttribute('data-tokens')) > 0);
		await tree.click();
		await page.waitForFunction((cid) => location.hash.includes(`/memory/chat/${cid}`), convId2, { timeout: 15000 });
		check(`${width}: it opens this chat's page in Memory`, true);
		await page.goBack();
		await page.waitForFunction((cid) => location.hash.includes(`/chat/${cid}`), convId2, { timeout: 15000 });
		if (width === 1440) await page.screenshot({ path: path.join(SHOTS, 'context-drop-1440.png') });
		if (inDrawer) await page.keyboard.press('Escape');
	}

	console.log('--- an old compaction (1440)');
	await open(1440, 900, convId3);
	await page.locator('[aria-label="Context usage"]:visible').first().click();
	await page.waitForSelector('[data-testid="context-rows"]', { timeout: 30000 }).catch(() => {});
	await page.waitForSelector('[data-testid="context-last-compacted"]', { timeout: 30000 });
	const oldLine = (await page.getByTestId('context-last-compacted').textContent())?.trim() ?? '';
	check(`an old compaction shows only its time and the steps kept, no made-up numbers: "${oldLine}"`, /^Last compacted .+, 2 steps kept as written\.$/.test(oldLine) && !/before|after|about/.test(oldLine));
	check('and nothing to fold means no "Next to drop" row', (await page.getByTestId('context-next-drop').count()) === 0);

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
	for (const c of [convId, convId2, convId3]) {
		await post('/api/messages/delete-where', { field: 'convId', op: 'eq', value: c });
		await post('/api/conversations/delete', { ids: [c] });
	}
	for (const d of [proj, profile]) fs.rmSync(d, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length}/${results.length} checks passed`, DATA ? '' : '');
process.exit(results.every(Boolean) ? 0 : 1);
