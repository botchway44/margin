// Working memory with the real model: in chat 1 the model saves a fact into its notes file with its own
// file tool; in a brand-new chat on the same folder it knows the fact (the notes are loaded into the prompt).
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { dataDir } = createRequire(import.meta.url)('../datadir.js');

const dir = path.resolve(import.meta.dirname, '..');
const get = async (p) => (await fetch(STORE + p)).json();
const post = (p, b) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'wn-proj-'));
fs.writeFileSync(path.join(proj, 'README.md'), '# A small demo project\n');
const word = `ship-it-${Math.floor(1000 + Math.random() * 9000)}`;
const previous = (await get('/api/workspace/remembered')).path;
const base = path.join(dataDir(), 'workspaces');
const before = new Set(fs.existsSync(base) ? fs.readdirSync(base) : []);

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
const ask = async (page, text, until, ms = 240000) => {
	const box = page.getByRole('textbox');
	await box.click();
	await box.fill(text);
	const sent = Date.now();
	await page.keyboard.press('Enter');
	for (let i = 0; i < ms / 2000; i++) {
		await page.waitForTimeout(2000);
		const allow = page.getByRole('button', { name: 'Allow once' });
		if (await allow.count()) await allow.first().click().catch(() => {});
		if (await until(sent)) return true;
	}
	return false;
};
let notesFile = '';
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await app.evaluate((_e, p) => global.__desktop.setWorkspace(p), proj);
	const folders = fs.readdirSync(base).filter((n) => !before.has(n));
	check('opening a folder creates its notes folder (outside the project)', folders.length === 1 && fs.existsSync(path.join(base, folders[0], 'NOTES.md')) && fs.readdirSync(proj).join() === 'README.md');
	notesFile = path.join(base, folders[0], 'NOTES.md');
	await page.waitForTimeout(5000); // opening a folder reloads the page: let it finish
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(4000);

	const saved = await ask(page, `Remember for this project: the deploy command is "make ${word}". Save that in your working notes file with your file tools, then reply with just: saved.`, async () => fs.readFileSync(notesFile, 'utf8').includes(word));
	check('chat 1: the model wrote the fact into NOTES.md with its own tool', saved);
	await page.waitForTimeout(15000); // let the reply finish

	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(4000);
	let reply = '';
	const firstConv = new Set((await get('/api/conversations')).map((c) => c.id));
	const known = await ask(page, 'What is the deploy command for this project? Answer in one line.', async (sent) => {
		const convs = (await get('/api/conversations')).filter((c) => !firstConv.has(c.id));
		if (!convs.length) return false;
		const msgs = (await get('/api/messages')).filter((m) => m.convId === convs[0].id && m.role === 'assistant' && m.type === 'text' && m.timestamp >= sent - 500);
		reply = msgs.map((m) => m.content).join(' ');
		return new RegExp(word).test(reply);
	});
	console.log('        answer in the new chat:', reply.replace(/\n/g, ' ').slice(0, 200));
	check('chat 2 (a brand-new chat): it knows the deploy command from the notes', known);
} finally {
	await app.close();
	for (const c of await get('/api/conversations')) {
		if (c.cwd && c.cwd.includes(path.basename(proj))) {
			await post('/api/messages/delete-where', { field: 'convId', op: 'eq', value: c.id });
			await post('/api/conversations/delete', { ids: [c.id] });
		}
	}
	await post('/api/workspace', { path: previous || null });
	for (const n of fs.existsSync(base) ? fs.readdirSync(base) : []) if (!before.has(n)) fs.rmSync(path.join(base, n), { recursive: true, force: true });
	fs.rmSync(proj, { recursive: true, force: true });
	fs.rmSync(profile, { recursive: true, force: true });
}
console.log('workspace restored to:', (await get('/api/workspace/remembered')).path, '|', (await get('/api/conversations')).length, 'conversations');
process.exit(results.every(Boolean) ? 0 : 1);
