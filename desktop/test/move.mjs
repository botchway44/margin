// /move and /copy in the real app. The page's calls to the chat store are redirected to a separate throwaway store
// (its own temporary database), so the running store and the real chats are never touched. The model is not used.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'move-store-'));
const PORT = 8199;
const TEST = `http://127.0.0.1:${PORT}`;
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const rand = crypto.randomBytes(3).toString('hex');
const home = os.homedir();
const OLD = fs.mkdtempSync(path.join(os.tmpdir(), 'move-old-'));
const NEW = path.join(home, 'Documents', 'Github', `zz-move-new-${rand}`);
const AMB1 = path.join(home, 'Documents', 'Github', `zz-amb-${rand}`);
const AMB2 = path.join(home, 'Documents', 'School', `zz-amb-${rand}`);
const ALL = path.join(home, 'Documents', 'Github', `zz-move-all-${rand}`);
for (const d of [NEW, AMB1, AMB2, ALL]) fs.mkdirSync(d, { recursive: true });
fs.mkdirSync(path.join(OLD, 'sub'));
fs.writeFileSync(path.join(OLD, 'a.py'), 'print(1)');
fs.writeFileSync(path.join(OLD, 'sub', 'b.txt'), 'b');
fs.writeFileSync(path.join(OLD, 'not-mine.txt'), 'made by a shell command, not by write_file');

const server = spawn('uv', ['run', '-q', 'chatstore', '--port', String(PORT), '--db', `${T}/chats.db`, '--workspace-file', `${T}/ws.json`, '--episodes-dir', `${T}/ep`, '--notes-dir', `${T}/notes`, '--chats-dir', `${T}/chats`, '--log-dir', `${T}/logs`, '--summarizer-file', `${T}/s.json`, '--memory-dir', `${T}/mem`, '--no-sandbox', '--allow-origin', UI], { cwd: path.join(dir, '..', 'store'), env: { ...process.env, PATH: `${home}/.local/bin:${process.env.PATH}` }, stdio: 'ignore' });
for (let i = 0; i < 40; i++) { try { if ((await fetch(`${TEST}/health`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 500)); }
const get = async (p) => (await fetch(TEST + p)).json();
const post = (p, b) => fetch(TEST + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });

async function makeChat(cwd, written) {
	const id = crypto.randomUUID();
	const root = { id: crypto.randomUUID(), convId: id, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 5000 };
	const user = { id: crypto.randomUUID(), convId: id, role: 'user', type: 'text', content: 'write some files', extra: [], parent: root.id, children: [], timestamp: Date.now() - 4000 };
	const calls = written.map((p, i) => ({ id: `c${i}`, type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: p, content: 'x' }) } }));
	const asst = { id: crypto.randomUUID(), convId: id, role: 'assistant', type: 'text', content: '', toolCalls: JSON.stringify(calls), extra: [], parent: user.id, children: [], timestamp: Date.now() - 3000 };
	root.children = [user.id]; user.children = [asst.id];
	await post('/api/conversations/put', { docs: [{ id, name: 'zz-move', cwd, lastModified: Date.now(), currNode: asst.id }] });
	await post('/api/messages/put', { docs: [root, user, asst] });
	return id;
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	// every call the page makes to the stack's store goes to this spec's own throwaway store (which has the working-directory test data)
	await page.route(`${STORE}/**`, (route) => route.continue({ url: route.request().url().replace(STORE, TEST) }));
	const run = async (id, command) => {
		await page.evaluate((cid) => { location.hash = `#/chat/${cid}`; location.reload(); }, id);
		await page.waitForTimeout(5000);
		const box = page.getByRole('textbox');
		await box.click(); await box.fill(''); await box.type(command, { delay: 15 });
		await page.waitForTimeout(700);
		await page.keyboard.press('Enter');
		await page.waitForTimeout(3500);
	};
	const conv = async (id) => (await get('/api/conversations')).find((c) => c.id === id);

	// 1. /move with a short name: only the files the chat wrote come along
	const a = await makeChat(OLD, [path.join(OLD, 'a.py'), path.join(OLD, 'sub', 'b.txt')]);
	await run(a, `/move Github/zz-move-new-${rand}`);
	check('1a: the files the chat wrote were moved (a.py and sub/b.txt are in the new folder)', fs.existsSync(path.join(NEW, 'a.py')) && fs.existsSync(path.join(NEW, 'sub', 'b.txt')));
	check('1b: they are gone from the old folder', !fs.existsSync(path.join(OLD, 'a.py')) && !fs.existsSync(path.join(OLD, 'sub', 'b.txt')));
	check('1c: a file the chat did not write with its tools stayed where it was', fs.existsSync(path.join(OLD, 'not-mine.txt')) && !fs.existsSync(path.join(NEW, 'not-mine.txt')));
	check('1d: the chat now works in the new folder', (await conv(a))?.cwd === fs.realpathSync(NEW));
	const said = (await get('/api/messages')).filter((m) => m.convId === a && m.role === 'user' && /working directory/i.test(m.content));
	check('1e: the chat history says the working directory changed (so the model knows)', said.length > 0);
	await page.screenshot({ path: path.join(os.tmpdir(), 'move-1.png') });

	// 2. a name that matches two places: nothing happens until a full path is given
	const b = await makeChat(OLD, []);
	await run(b, `/copy zz-amb-${rand}`);
	check('2a: an ambiguous name lists both places', (await page.getByText('More than one folder matches').count()) > 0);
	check('2b: and changes nothing', (await conv(b))?.cwd === OLD && fs.readdirSync(AMB1).length === 0 && fs.readdirSync(AMB2).length === 0);

	// 3. /copy ... all: copies everything, keeps the originals
	const c = await makeChat(OLD, []);
	await run(c, `/copy ${ALL} all`);
	check('3a: "all" copied every file (including the one made by a shell command)', fs.existsSync(path.join(ALL, 'not-mine.txt')) && fs.existsSync(path.join(OLD, 'not-mine.txt')));
	check('3b: the chat works in the new folder', (await conv(c))?.cwd === fs.realpathSync(ALL));

	// 4. a name that matches nothing
	const d = await makeChat(OLD, []);
	await run(d, '/move zz-no-such-folder-anywhere');
	check('4: a name that matches nothing says so and changes nothing', (await page.getByText('No folder found').count()) > 0 && (await conv(d))?.cwd === OLD);
} finally {
	await app.close();
	server.kill('SIGTERM');
	for (const x of [OLD, NEW, AMB1, AMB2, ALL, T, profile]) fs.rmSync(x, { recursive: true, force: true });
}
console.log('cleaned up:', ![NEW, AMB1, AMB2, ALL].some((x) => fs.existsSync(x)));
process.exit(results.every(Boolean) ? 0 : 1);
