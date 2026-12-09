// Pins, in the real app with the real model: /pin through the real command (it goes to the chat store), then a compaction, then ask. The pins block is HELD in
// the system message and rebuilt at the compaction; /unpin afterwards rides as a note on the next user message (docs/plans/pins.md section 5). The scripted twin is pins-prompt.mjs.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { dataDir } = createRequire(import.meta.url)('../datadir.js');

const dir = path.resolve(import.meta.dirname, '..');
const home = dataDir();
const get = async (p) => (await fetch(STORE + p)).json();
const post = (p, b) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const word = `BANANA-${Math.floor(1000 + Math.random() * 9000)}`;
const convId = crypto.randomUUID();
const topics = ['harbours', 'beekeeping', 'volcanoes', 'chess', 'bread', 'railways', 'tides', 'violins', 'glaciers', 'lighthouses'];
const prose = (t, k) => Array.from({ length: 75 }, (_, n) => `Note ${k}.${n} about ${t}: the ${t} of the old world were studied by patient people who wrote careful records and passed their lessons on. `).join('');
const msgs = [{ id: crypto.randomUUID(), convId, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 1e6 }];
let t0 = Date.now() - 9e5;
for (let i = 0; i < 12; i++) {
	const prev = msgs.at(-1);
	const m = { id: crypto.randomUUID(), convId, role: i % 2 ? 'assistant' : 'user', type: 'text', content: prose(topics[i % 10], i), extra: [], parent: prev.id, children: [], timestamp: (t0 += 1000) };
	prev.children.push(m.id);
	msgs.push(m);
}
await post('/api/conversations/put', { docs: [{ id: convId, name: 'zz-pins', lastModified: Date.now(), currNode: msgs.at(-1).id }] });
await post('/api/messages/put', { docs: msgs });
const conv = async () => (await get('/api/conversations')).find((c) => c.id === convId);
const pins = async () => (await get(`/api/pins?conv=${convId}`)).pins.map((p) => p.text);
const mine = async () => (await get('/api/messages')).filter((m) => m.convId === convId);

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.evaluate((id) => { location.hash = `#/chat/${id}`; location.reload(); }, convId);
	await page.waitForTimeout(5000);
	// what the app really sends the model: the system message of each request
	const systems = [];
	const lastUsers = [];
	await page.route('**/v1/chat/completions', async (route) => {
		const req = route.request();
		try { const body = JSON.parse(req.postData() || '{}'); if (req.method() === 'POST' && body.n_predict !== 0 && Array.isArray(body.messages)) { systems.push(String(body.messages.find((m) => m.role === 'system')?.content ?? '')); lastUsers.push(String(body.messages.filter((m) => m.role === 'user').at(-1)?.content ?? '')); } } catch { /* not json */ }
		await route.continue();
	});
	const box = page.getByRole('textbox');
	const type = async (text) => { await box.click(); await box.fill(text); await page.waitForTimeout(500); await page.keyboard.press('Enter'); };

	await type(`/pin the secret word is ${word}`);
	for (let i = 0; i < 15 && !(await pins()).length; i++) await page.waitForTimeout(1000);
	check('1a: /pin stored the fact in the chat store', (await pins())[0] === `the secret word is ${word}`);
	check('1a2: the old pinnedFacts field was not written', !(await conv())?.pinnedFacts?.length);
	check('1b: the command was not sent to the model as a message', !(await mine()).some((m) => m.role === 'user' && m.content.includes('/pin')));
	await type('/pins');
	check('1c: /pins shows the fact', (await page.getByText(`1. the secret word is ${word}`).count()) > 0);

	await type('/compact');
	let node;
	for (let i = 0; i < 120 && !node; i++) { await page.waitForTimeout(2000); node = (await mine()).find((m) => m.type === 'compaction' && m.content.trim()); }
	check('2a: the chat was compacted', Boolean(node));
	console.log('        the summary mentions the pinned word:', Boolean(node) && node.content.includes(word), '(it does not need to)');
	await page.waitForTimeout(8000);

	const sent = Date.now();
	await type('What is the secret word I pinned? Answer in one short sentence.');
	let reply = '';
	for (let i = 0; i < 90 && !reply.includes(word); i++) {
		await page.waitForTimeout(2000);
		const a = page.getByRole('button', { name: 'Allow once' });
		if (await a.count()) await a.first().click().catch(() => {});
		reply = (await mine()).filter((m) => m.role === 'assistant' && m.type === 'text' && m.timestamp >= sent - 500).map((m) => m.content).join(' ');
	}
	console.log('        answer:', reply.replace(/\n/g, ' ').slice(0, 160));
	check('2b: after the compaction the model still knows the pinned word', reply.includes(word));
	check('2c: the request carried the pinned word in its system message (not only in the summary)', systems.length > 0 && systems.at(-1).includes(`the secret word is ${word}`) && systems.at(-1).includes('Pins for this chat'));
	await page.waitForTimeout(8000);

	await type('/unpin all');
	for (let i = 0; i < 15 && (await pins()).length; i++) await page.waitForTimeout(1000);
	check('3a: /unpin all removed it from the store', !(await pins()).length);
	const sent2 = Date.now();
	await type('What is the secret word I pinned? Answer in one short sentence.');
	let reply2 = '';
	for (let i = 0; i < 60 && !reply2.trim(); i++) { await page.waitForTimeout(2000); reply2 = (await mine()).filter((m) => m.role === 'assistant' && m.type === 'text' && m.timestamp >= sent2 - 500 && m.content.trim()).map((m) => m.content).join(' '); }
	await page.waitForTimeout(6000);
	reply2 = (await mine()).filter((m) => m.role === 'assistant' && m.type === 'text' && m.timestamp >= sent2 - 500).map((m) => m.content).join(' ');
	console.log('        answer after unpin:', reply2.replace(/\n/g, ' ').slice(0, 160));
	// the model's own earlier answer is in the chat, so it may still repeat the word: look at what is SENT instead
	check('3b: after /unpin the system message no longer carries the pin', systems.length > 0 && !systems.at(-1).includes('Pins for this chat') && !systems.at(-1).includes(`the secret word is ${word}`));
} finally {
	await app.close();
	await post('/api/messages/delete-where', { field: 'convId', op: 'eq', value: convId });
	await post('/api/conversations/delete', { ids: [convId] });
	fs.rmSync(path.join(home, 'chats', convId), { recursive: true, force: true });
	fs.rmSync(profile, { recursive: true, force: true });
}
console.log('restored:', (await get('/api/conversations')).length, 'conversations');
process.exit(results.every(Boolean) ? 0 : 1);
