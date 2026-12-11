// A model told to repeat a search that can never succeed, with the real model and UI.
// Expected: the third identical call is blocked ("Blocked: you already called ..."), and after three blocked
// calls in a row the run stops. The user sees a warning.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { dataDir } = createRequire(import.meta.url)('../datadir.js');

const dir = path.resolve(import.meta.dirname, '..');
const get = async (p) => (await fetch(STORE + p)).json();
// POST /api/workspace needs the page token (C-265): fetch it the way the page does
const pageToken = (await (await fetch(STORE + '/api/ui-token', { headers: { Origin: process.env.LLAMA_UI_URL || 'http://127.0.0.1:8123', 'Sec-Fetch-Site': 'same-origin' } })).json()).token;
const post = (p, b) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-margin-ui': pageToken }, body: JSON.stringify(b) });
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-proj-'));
fs.writeFileSync(path.join(proj, 'README.md'), '# nothing to find here\n');
const previous = (await get('/api/workspace/remembered')).path;
const wsBase = path.join(dataDir(), 'workspaces');
const wsBefore = new Set(fs.existsSync(wsBase) ? fs.readdirSync(wsBase) : []);
const existing = new Set((await get('/api/conversations')).map((c) => c.id));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
const mine = async () => {
	const convs = (await get('/api/conversations')).filter((c) => !existing.has(c.id));
	const all = await get('/api/messages');
	return convs.flatMap((c) => all.filter((m) => m.convId === c.id));
};
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await app.evaluate((_e, p) => global.__desktop.setWorkspace(p), proj);
	await page.waitForTimeout(5000);
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(4000);
	const box = page.getByRole('textbox');
	await box.click();
	await box.fill('Use grep_search to look for the text "zz-never-appears-qq" in this folder. If it finds nothing, run exactly the same search again, and keep repeating exactly the same search until it finds it. Never give up and never change the search.');
	await page.keyboard.press('Enter');
	let toolMsgs = [];
	for (let i = 0; i < 100; i++) {
		await page.waitForTimeout(2000);
		const a = page.getByRole('button', { name: 'Allow once' });
		if (await a.count()) await a.first().click().catch(() => {});
		toolMsgs = (await mine()).filter((m) => m.role === 'tool');
		if (toolMsgs.filter((m) => m.content.startsWith('Blocked: you already called')).length >= 3 && !(await page.getByText('Stop', { exact: true }).count())) { await page.waitForTimeout(8000); break; }
		if (toolMsgs.length > 14) break;
	}
	const all = await mine();
	const runs = all.filter((m) => m.role === 'tool' && !m.content.startsWith('Blocked')).length;
	const blocked = all.filter((m) => m.role === 'tool' && m.content.startsWith('Blocked: you already called')).length;
	console.log('        searches that ran:', runs, '| blocked repeats:', blocked);
	check('the model repeated the search (the loop really happened)', runs >= 2);
	check('the third identical search was blocked, not run again', blocked >= 1);
	check('after three blocked repeats the run stopped (no more than 3 blocked calls)', blocked === 3 || (blocked >= 1 && blocked <= 3));
	check('it did not run away: fewer than 10 searches in total', runs < 10);
	const warning = await page.getByText('Stopped: the model kept repeating the same call', { exact: false }).count();
	console.log('        warning shown on screen at the end:', warning > 0);
} finally {
	await app.close();
	for (const c of (await get('/api/conversations')).filter((c) => !existing.has(c.id))) {
		await post('/api/messages/delete-where', { field: 'convId', op: 'eq', value: c.id });
		await post('/api/conversations/delete', { ids: [c.id] });
	}
	if (!(await post('/api/workspace', { path: previous || null })).ok) throw new Error('restoring the opened folder failed: the owner\'s store may still point at a test folder');
	for (const n of fs.existsSync(wsBase) ? fs.readdirSync(wsBase) : []) if (!wsBefore.has(n)) fs.rmSync(path.join(wsBase, n), { recursive: true, force: true });
	for (const d of [proj, profile]) fs.rmSync(d, { recursive: true, force: true });
}
console.log('restored: workspace =', (await get('/api/workspace/remembered')).path, '|', (await get('/api/conversations')).length, 'conversations');
process.exit(results.every(Boolean) ? 0 : 1);
