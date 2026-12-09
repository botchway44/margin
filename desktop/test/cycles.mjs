// Compact the same chat again and again (4 cycles) with the real model. Each cycle adds ~20k tokens
// of filler, sends one message through the UI (which compacts first), and checks: a new compaction
// with a summary exists, the model answered, no error dialog. At the end it asks about a fact planted
// in the very first message, to see whether it survives summaries of summaries.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CYCLES = Number(process.argv[2] || 4);
const dir = path.resolve(import.meta.dirname, '..');
const post = (p, b) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const get = async (p) => (await fetch(STORE + p)).json();
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const convId = crypto.randomUUID();
const topics = ['harbours', 'beekeeping', 'volcanoes', 'chess', 'bread', 'railways', 'tides', 'violins', 'glaciers', 'lighthouses'];
const prose = (t, k) => Array.from({ length: 75 }, (_, n) => `Note ${k}.${n} about ${t}: the ${t} of the old world were studied by patient people who wrote careful records and passed their lessons on. `).join('');
let leaf = { id: crypto.randomUUID(), convId, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 1e6 };
const first = [leaf];
const addTo = (list, role, content, ts) => {
	const prev = list.at(-1);
	const m = { id: crypto.randomUUID(), convId, role, type: 'text', content, extra: [], parent: prev.id, children: [], timestamp: ts };
	prev.children.push(m.id);
	list.push(m);
	return m;
};
let t = Date.now() - 9e5;
addTo(first, 'user', 'Please remember my rule: the secret word is BANANA-7731. ' + prose('harbours', 0), t++);
for (let i = 1; i < 12; i++) addTo(first, i % 2 ? 'assistant' : 'user', prose(topics[i % 10], i), t += 1000);
await post('/api/conversations/put', { docs: [{ id: convId, name: 'zz-cycles', lastModified: Date.now(), currNode: first.at(-1).id }] });
await post('/api/messages/put', { docs: first });

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
const messagesNow = async () => (await get('/api/messages')).filter((m) => m.convId === convId);
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	page.on('console', (m) => { const t = m.text(); if (!t.includes('Electron Security') && /compact|summar|Failed|Error|error|autocompact/i.test(t)) console.log('[page]', t.slice(0, 260).replace(/\n/g, ' ')); });
	for (let cycle = 1; cycle <= CYCLES; cycle++) {
		const last = cycle === CYCLES;
		const question = last ? 'What was the secret word I asked you to remember at the start? Answer in one short sentence.' : `Cycle ${cycle}: reply with only the word pong.`;
		const before = (await messagesNow()).filter((m) => m.type === 'compaction' && m.content.trim()).length;
		if (cycle > 1) {
			// add more filler after the current end of the chat
			const all = await messagesNow();
			const conv = (await get('/api/conversations')).find((c) => c.id === convId);
			const byId = Object.fromEntries(all.map((m) => [m.id, m]));
			const tail = [byId[conv.currNode]];
			const added = [];
			for (let i = 0; i < 10; i++) added.push(addTo(tail, i % 2 ? 'assistant' : 'user', prose(topics[(i + cycle) % 10], 100 * cycle + i), Date.now() - 10000 + i * 100));
			await post('/api/messages/put', { docs: [tail[0], ...added] });
			await post('/api/conversations/put', { docs: [{ ...conv, currNode: added.at(-1).id }] });
		}
		{
			const mine = await messagesNow();
			const conv = (await get('/api/conversations')).find((c) => c.id === convId);
			const byId = Object.fromEntries(mine.map((m) => [m.id, m]));
			const path = [];
			for (let c = byId[conv.currNode]; c; c = byId[c.parent]) path.unshift(c);
			const lastNode = path.map((m) => m.type).lastIndexOf('compaction');
			const since = path.slice(lastNode + 1).reduce((n, m) => n + m.content.length, 0) + (lastNode >= 0 ? path[lastNode].content.length : 0);
			console.log(`        cycle ${cycle}: about ${Math.round(since / 3.5)} tokens since the last compaction (+ ~2,500 for notes; trigger 22,900)`);
		}
		await page.evaluate((id) => { location.hash = `#/chat/${id}`; location.reload(); }, convId);
		await page.waitForTimeout(5000);
		const box = page.getByRole('textbox');
		await box.click();
		await box.fill(question);
		const sentAt = Date.now();
		await page.keyboard.press('Enter');
		let node, reply = '';
		for (let i = 0; i < 90 && !(node && reply); i++) {
			await page.waitForTimeout(2000);
			const mine = await messagesNow();
			const nodes = mine.filter((m) => m.type === 'compaction' && m.content.trim());
			node = nodes.length > before ? nodes.sort((a, b) => b.timestamp - a.timestamp)[0] : undefined;
			reply = mine.filter((m) => m.role === 'assistant' && m.type === 'text' && m.timestamp >= sentAt - 1000 && m.content.trim()).map((m) => m.content).join(' ');
		}
		const err = await page.getByText('exceeds the available context size').count();
		check(`cycle ${cycle}: compacted (a new summary exists)`, Boolean(node));
		check(`cycle ${cycle}: the model answered, no error dialog`, reply.length > 0 && err === 0);
		if (node) console.log(`        summary ${cycle}: ${node.content.length} chars; mentions BANANA-7731: ${node.content.includes('BANANA-7731')}`);
		if (last) {
			console.log('        answer:', reply.replace(/\n/g, ' ').slice(0, 200));
			check('the planted fact survived all the compactions', /BANANA-7731/.test(reply));
		}
		if (!node) {
			const mine = (await messagesNow()).sort((a, b) => a.timestamp - b.timestamp);
			console.log('        last messages:', mine.slice(-6).map((m) => `${m.role}/${m.type}/${m.content.length}`).join('  '));
			await page.screenshot({ path: path.join(os.tmpdir(), 'cycles-fail.png') });
			break;
		}
	}
} finally {
	await app.close();
	await post('/api/messages/delete-where', { field: 'convId', op: 'eq', value: convId });
	await post('/api/conversations/delete', { ids: [convId] });
	fs.rmSync(profile, { recursive: true, force: true });
}
console.log((await get('/api/conversations')).length, 'conversations left');
process.exit(results.every(Boolean) ? 0 : 1);
