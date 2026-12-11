// The "working directory" Browse button in the desktop app: the folder the person clicks is the folder the chat gets.
// Two folders share one name, and the dialog is scripted to choose each in turn. The old code looked the NAME up and
// took the first match, so one of the two could never be chosen. Nothing here names a fixed folder.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import crypto from 'node:crypto';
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
const rand = crypto.randomBytes(3).toString('hex');
const same = `zz-same-${rand}`;
const ONE = path.join(os.homedir(), `zz-pick-a-${rand}`, same);
const TWO = path.join(os.homedir(), `zz-pick-b-${rand}`, same);
for (const d of [ONE, TWO]) fs.mkdirSync(d, { recursive: true });

const previous = (await get('/api/workspace/remembered')).path;
const existing = new Set((await get('/api/conversations')).map((c) => c.id));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.waitForTimeout(4000);

	const id = crypto.randomUUID();
	const root = { id: crypto.randomUUID(), convId: id, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 5000 };
	const user = { id: crypto.randomUUID(), convId: id, role: 'user', type: 'text', content: 'hello', extra: [], parent: root.id, children: [], timestamp: Date.now() - 4000 };
	const asst = { id: crypto.randomUUID(), convId: id, role: 'assistant', type: 'text', content: 'hi', extra: [], parent: user.id, children: [], timestamp: Date.now() - 3000 };
	root.children = [user.id]; user.children = [asst.id];
	await post('/api/conversations/put', { docs: [{ id, name: 'zz-cwd-pick', lastModified: Date.now(), currNode: asst.id }] });
	await post('/api/messages/put', { docs: [root, user, asst] });
	await page.evaluate((cid) => { location.hash = `#/chat/${cid}`; location.reload(); }, id);
	await page.waitForTimeout(5000);

	check('0: the page sees the desktop folder dialog', await page.evaluate(() => typeof window.desktop?.pickFolder === 'function'));
	const choose = async (folder) => {
		await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, folder);
		const box = page.getByRole('textbox');
		await box.click(); await box.fill(''); await box.type('/cwd', { delay: 20 });
		await page.waitForTimeout(800);
		await page.keyboard.press('Enter');
		await page.waitForTimeout(800);
		await page.getByRole('button', { name: 'Browse' }).first().click();
		await page.waitForTimeout(2500);
		const conv = (await get('/api/conversations')).find((c) => c.id === id);
		const said = (await get('/api/messages')).filter((m) => m.convId === id && String(m.content).startsWith('Set working directory to')).map((m) => m.content);
		return { cwd: conv?.cwd, said: said.at(-1) ?? '' };
	};

	const a = await choose(ONE);
	console.log('        chose', ONE, '->', a.cwd);
	check('1: choosing the FIRST folder sets exactly that folder', a.cwd === fs.realpathSync(ONE) || a.cwd === ONE);
	const b = await choose(TWO);
	console.log('        chose', TWO, '->', b.cwd);
	check('2: choosing the SECOND folder (same name) sets exactly that folder, not the first', b.cwd === fs.realpathSync(TWO) || b.cwd === TWO);
	check('3: the chat says which folder it was set to', b.said.includes(path.basename(path.dirname(TWO))));
	const c = await choose(ONE);
	check('4: and back to the first again: the choice always wins, no folder is favoured', c.cwd === fs.realpathSync(ONE) || c.cwd === ONE);
} finally {
	await app.close();
	for (const c of (await get('/api/conversations')).filter((c) => !existing.has(c.id))) {
		await post('/api/messages/delete-where', { field: 'convId', op: 'eq', value: c.id });
		await post('/api/conversations/delete', { ids: [c.id] });
		fs.rmSync(path.join(dataDir(), 'chats', c.id), { recursive: true, force: true });
	}
	if (!(await post('/api/workspace', { path: previous || null })).ok) throw new Error('restoring the opened folder failed: the owner\'s store may still point at a test folder');
	for (const d of [path.dirname(ONE), path.dirname(TWO)]) fs.rmSync(d, { recursive: true, force: true });
	fs.rmSync(profile, { recursive: true, force: true });
}
process.exit(results.every(Boolean) ? 0 : 1);
