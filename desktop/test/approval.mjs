// "Approve tool calls": the default runs everything without asking and the chat store's private files stay blocked;
// the middle level still asks when a call leaves the folder. Only the model is scripted; the tool server is real.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack-scripted.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fetchPageToken } from './helpers/page-token.mjs';
const { dataDir } = createRequire(import.meta.url)('../datadir.js');

const dir = path.resolve(import.meta.dirname, '..');
const get = async (p) => (await fetch(STORE + p)).json();
// POST /api/workspace needs the page token (C-265): fetch it the way the page does
const pageToken = await fetchPageToken(STORE, UI);
const post = (p, b) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-margin-ui': pageToken }, body: JSON.stringify(b) });
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-proj-'));
const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-outside-'));
fs.writeFileSync(path.join(outside, 'OUTSIDE-MARKER.txt'), 'x');
const db = path.join(dataDir(), 'chats.db');
const previous = (await get('/api/workspace/remembered')).path;
const wsBase = path.join(dataDir(), 'workspaces');
const wsBefore = new Set(fs.existsSync(wsBase) ? fs.readdirSync(wsBase) : []);
const existing = new Set((await get('/api/conversations')).map((c) => c.id));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
const chunk = (obj) => `data: ${JSON.stringify({ id: 'chatcmpl-scripted', object: 'chat.completion.chunk', model: 'scripted', ...obj })}\n\n`;
let turn = 0;
let script = [];
const toolPosts = []; // every POST to llama-server's /tools the page makes (what the tool server was actually asked)
const mine = async () => { const convs = (await get('/api/conversations')).filter((c) => !existing.has(c.id)); const all = await get('/api/messages'); return all.filter((m) => convs.some((c) => c.id === m.convId)); };
async function scenario(page, level) {
	turn = 0;
	const sent = Date.now();
	// the app keeps its settings in the store's prefs file (services/app-storage.ts), not in the browser: write the level there, then reload
	const prefs = (await get('/api/prefs')).items ?? {};
	const c = JSON.parse(prefs['Margin.config'] || '{}');
	if (level) c.toolApproval = level; else delete c.toolApproval;
	await post('/api/prefs', { key: 'Margin.config', value: JSON.stringify(c) });
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(5000);
	const box = page.getByRole('textbox');
	await box.click();
	await box.fill(`go ${level ?? 'default'}`);
	await page.keyboard.press('Enter');
	let cardSeen = false;
	for (let i = 0; i < 40; i++) {
		await page.waitForTimeout(1500);
		if (await page.getByText('wants to use a place outside the opened folder').count()) { cardSeen = true; await page.getByRole('button', { name: 'Allow once' }).first().click().catch(() => {}); }
		const a = page.getByRole('button', { name: 'Allow once' });
		if (await a.count()) await a.first().click().catch(() => {});
		if (turn >= script.length + 1) { await page.waitForTimeout(3000); break; }
	}
	const tools = (await mine()).filter((m) => m.role === 'tool' && m.timestamp >= sent - 500).map((m) => m.content);
	// the card can appear and be answered between the two polls above, so the run log is the proof: a card the person answered writes tool.outside_allowed
	const answered = (await get('/api/log?tail=100&kind=tool.outside_')).some((e) => e.kind === 'tool.outside_allowed' || e.kind === 'tool.outside_always' || e.kind === 'tool.outside_denied');
	return { cardSeen: cardSeen || answered, tools };
}
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await app.evaluate((_e, p) => global.__desktop.setWorkspace(p), proj);
	await page.waitForTimeout(5000);
	page.on('request', (r) => { if (r.method() === 'POST' && new URL(r.url()).pathname === '/tools') toolPosts.push(r.postData() ?? ''); });
	script = [
		{ name: 'exec_shell_command', args: { command: `ls ${outside}`, description: 'list' } },
		{ name: 'read_file', args: { path: db } }
	];
	await page.route('**/v1/chat/completions', async (route) => {
		const req = route.request();
		if (req.method() !== 'POST') return route.continue();
		let body = {}; try { body = JSON.parse(req.postData() || '{}'); } catch { /* not json */ }
		if (body.n_predict === 0) return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
		turn++;
		const c = script[turn - 1];
		const done = !c;
		const delta = done ? { role: 'assistant', content: 'finished' } : { role: 'assistant', content: '', tool_calls: [{ index: 0, id: `call_${turn}`, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } }] };
		await route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: chunk({ choices: [{ index: 0, delta, finish_reason: null }] }) + chunk({ choices: [{ index: 0, delta: {}, finish_reason: done ? 'stop' : 'tool_calls' }], timings: { prompt_n: 10, predicted_n: 5 } }) + 'data: [DONE]\n\n' });
	});

	const d = await scenario(page, undefined);
	console.log('        default level, tool results:', d.tools.map((t) => t.slice(0, 60).replace(/\n/g, ' ')).join(' | '));
	check('1: at the default level no card was shown', d.cardSeen === false);
	check('2: the command that leaves the folder ran (its listing came back)', d.tools.some((t) => t.includes('OUTSIDE-MARKER.txt')));
	check('3: the chat store\'s database stayed blocked even though everything is automatic', d.tools.some((t) => t.startsWith('Blocked:') && t.includes('chats.db')));
	const log = (await get('/api/log?tail=50&kind=tool.')).map((e) => e.kind);
	check('4: the run log shows the automatic approval of the outside command and the blocked read', log.includes('tool.outside_auto') && log.includes('tool.blocked_private'));

	const f = await scenario(page, 'folder');
	console.log('        "folder" level, card seen:', f.cardSeen);
	check('5: at the middle level the card still appears when a call leaves the folder', f.cardSeen === true);

	// C-444: the store, not the page's text check, is the authority on where a path really leads; and silence from the store is never "yes".
	fs.symlinkSync(db, path.join(proj, 'link-db')); // a link in the project into the (throwaway) store folder: the page's typed check cannot see it
	fs.writeFileSync(path.join(proj, 'plain.txt'), 'PLAIN-MARKER');
	script = [{ name: 'read_file', args: { path: 'link-db' } }];
	let before = toolPosts.length;
	const l = await scenario(page, undefined);
	console.log('        read through a link, tool results:', l.tools.map((t) => t.slice(0, 70).replace(/\n/g, ' ')).join(' | '));
	check('6: a read through a link into the store folder is refused as private', l.tools.some((t) => t.startsWith('Blocked:')) && !l.tools.some((t) => t.includes('SQLite format')));
	check('6b: llama-server was never asked to read it', !toolPosts.slice(before).some((b) => b.includes('link-db')));

	script = [{ name: 'read_file', args: { path: 'plain.txt' } }];
	let ok = await scenario(page, undefined);
	check('7a: (positive control) with the store answering, a plain read in the folder runs', ok.tools.some((t) => t.includes('PLAIN-MARKER')) && toolPosts.some((b) => b.includes('plain.txt')));

	// the store does not answer: its guard endpoint refuses the connection, like a stopped store (stopping the real one would also take away the chat's record that this spec reads)
	await page.route('**/api/folderguard/check', (route) => route.abort('connectionrefused'));
	before = toolPosts.length;
	const q = await scenario(page, undefined);
	console.log('        read with the store not answering, tool results:', q.tools.map((t) => t.slice(0, 90).replace(/\n/g, ' ')).join(' | '));
	check('7: with the store not answering, a plain READ is refused with the reason', q.tools.some((t) => t.startsWith('Not run:') && t.includes('could not be reached')) && !q.tools.some((t) => t.includes('PLAIN-MARKER')));
	check('7b: llama-server was never asked to read it', !toolPosts.slice(before).some((b) => b.includes('plain.txt')));
	await page.unroute('**/api/folderguard/check');
} finally {
	await app.close();
	for (const c of (await get('/api/conversations')).filter((c) => !existing.has(c.id))) {
		await post('/api/messages/delete-where', { field: 'convId', op: 'eq', value: c.id });
		await post('/api/conversations/delete', { ids: [c.id] });
		fs.rmSync(path.join(dataDir(), 'chats', c.id), { recursive: true, force: true });
	}
	if (!(await post('/api/workspace', { path: previous || null })).ok) throw new Error('restoring the opened folder failed: the owner\'s store may still point at a test folder');
	for (const n of fs.existsSync(wsBase) ? fs.readdirSync(wsBase) : []) if (!wsBefore.has(n)) fs.rmSync(path.join(wsBase, n), { recursive: true, force: true });
	for (const x of [proj, outside, profile]) fs.rmSync(x, { recursive: true, force: true });
}
console.log('restored:', (await get('/api/conversations')).length, 'conversations');
process.exit(results.every(Boolean) ? 0 : 1);
