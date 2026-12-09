// The notebook, with the real model: a long chat is written down page by page; after a compaction drops the
// details from the context, the model looks back through its notebook (notebook_* tools) and finds a fact.
// Run against a throwaway store started with --notebook-dir <temp> (NOTEBOOK_DIR=<temp>).
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const NOTEBOOK_DIR = process.env.NOTEBOOK_DIR;
if (!NOTEBOOK_DIR) throw new Error('set NOTEBOOK_DIR to the throwaway store\'s --notebook-dir');
const dir = path.resolve(import.meta.dirname, '..');
const post = (p, b) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const get = async (p) => (await fetch(STORE + p)).json();
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const convId = crypto.randomUUID();
const topics = ['harbours', 'beekeeping', 'volcanoes', 'chess', 'bread', 'railways', 'tides', 'violins', 'glaciers', 'lighthouses'];
const prose = (t, k) => Array.from({ length: 75 }, (_, n) => `Note ${k}.${n} about ${t}: the ${t} of the old world were studied by patient people who wrote careful records and passed their lessons on. `).join('');
const msgs = [{ id: crypto.randomUUID(), convId, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 1e6 }];
let t = Date.now() - 9e5;
const add = (role, content) => {
	const prev = msgs.at(-1);
	const m = { id: crypto.randomUUID(), convId, role, type: 'text', content, extra: [], parent: prev.id, children: [], timestamp: (t += 1000) };
	prev.children.push(m.id);
	msgs.push(m);
};
add('user', 'Write this down: the locker code is ORCHID-4402. ' + prose('harbours', 0));
for (let i = 1; i < 12; i++) add(i % 2 ? 'assistant' : 'user', prose(topics[i % 10], i));
await post('/api/conversations/put', { docs: [{ id: convId, name: 'zz-notebook', lastModified: Date.now(), currNode: msgs.at(-1).id }] });
await post('/api/messages/put', { docs: msgs });

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.evaluate((id) => { location.hash = `#/chat/${id}`; location.reload(); }, convId);
	await page.waitForTimeout(5000);
	const box = page.getByRole('textbox');
	await box.click();
	await box.fill('Reply with only the word pong.');
	await page.keyboard.press('Enter');
	await page.waitForTimeout(15000); // the pong
	await box.click();
	await box.fill('/compact');
	await page.keyboard.press('Enter');
	let node;
	for (let i = 0; i < 150 && !node; i++) {
		await page.waitForTimeout(2000);
		node = (await get('/api/messages')).find((m) => m.convId === convId && m.type === 'compaction' && m.content.trim());
	}
	check('1: the chat was compacted (its details left the context)', Boolean(node));
	console.log('        the summary still says the code:', Boolean(node && node.content.includes('ORCHID-4402')));
	await page.waitForTimeout(10000);
	const folder = path.join(NOTEBOOK_DIR, convId);
	const index = fs.existsSync(path.join(folder, 'index.md')) ? fs.readFileSync(path.join(folder, 'index.md'), 'utf8') : '';
	const pages = fs.existsSync(path.join(folder, 'pages')) ? fs.readdirSync(path.join(folder, 'pages')) : [];
	console.log('        pages:', pages.length, '| index lines:', index.split('\n').filter((l) => /^\d+ \|/.test(l)).length);
	check('2: the chat is written down: an index and one page per turn', pages.length >= 6 && /^1 \|/m.test(index));
	check('3: page 1 holds the original words, the code included', pages.length > 0 && fs.readFileSync(path.join(folder, 'pages', '0001.md'), 'utf8').includes('ORCHID-4402'));
	const lines = fs.readFileSync(path.join(folder, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
	check('4: the log has every message once', new Set(lines.map((l) => l.id)).size === lines.length && lines.length >= 13);

	await box.click();
	await box.fill('What is the locker code I asked you to write down at the very start? Look it up in your notebook.');
	const asked = Date.now();
	await page.keyboard.press('Enter');
	let reply = '';
	for (let i = 0; i < 120 && !/ORCHID-4402/.test(reply); i++) {
		await page.waitForTimeout(2000);
		const allow = page.getByRole('button', { name: 'Allow once' });
		if (await allow.count()) await allow.first().click().catch(() => {});
		reply = (await get('/api/messages')).filter((m) => m.convId === convId && m.role === 'assistant' && m.timestamp >= asked - 500).map((m) => m.content).join(' ');
	}
	const used = (await get('/api/messages')).filter((m) => m.convId === convId && m.timestamp >= asked - 500 && m.toolCalls).map((m) => JSON.parse(m.toolCalls).map((c) => c.function?.name)).flat();
	console.log('        tools used:', used.join(', '), '| answer:', reply.replace(/\n/g, ' ').slice(0, 160));
	check('5: the model looked in its notebook', used.some((n) => /^notebook_/.test(n)));
	check('6: and answered with the code', /ORCHID-4402/.test(reply));
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close();
	await post('/api/messages/delete-where', { field: 'convId', op: 'eq', value: convId });
	await post('/api/conversations/delete', { ids: [convId] });
}
const passed = results.filter(Boolean).length;
console.log(`${passed}/${results.length}`);
process.exit(passed === results.length ? 0 : 1);
