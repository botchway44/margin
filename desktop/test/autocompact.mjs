// A nearly full chat: send one more message through the real UI and the REAL model.
// Expected: the UI compacts by itself first (a compaction node with a summary appears), the model
// answers, and no "exceeds the available context size" error shows. Run.sh must be up.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const post = (p, body) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const id = () => crypto.randomUUID();
const results = [];
const check = (name, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', name));

// ~12 messages of ~2000 tokens each: about 24,000 tokens, over 70% of a 32k window.
const topics = ['harbours', 'beekeeping', 'volcanoes', 'chess openings', 'bread', 'railways', 'tides', 'violins', 'glaciers', 'lighthouses', 'maps', 'moths'];
const sentence = (t, n) => `Note ${n} about ${t}: the ${t} of the old world were studied by patient people who wrote careful records, argued over small details, and passed their lessons on to students. `;
const long = (t) => Array.from({ length: 40 }, (_, n) => sentence(t, n)).join('');
const convId = id();
const root = { id: id(), convId, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 100000 };
const msgs = [root];
topics.forEach((t, i) => {
	const prev = msgs[msgs.length - 1];
	const m = { id: id(), convId, role: i % 2 === 0 ? 'user' : 'assistant', type: 'text', content: (i % 2 === 0 ? `Tell me about ${t}. ` : '') + long(t), extra: [], parent: prev.id, children: [], timestamp: Date.now() - 90000 + i * 1000 };
	prev.children.push(m.id);
	msgs.push(m);
});
const last = msgs[msgs.length - 1];
await post('/api/conversations/put', { docs: [{ id: convId, name: 'zz-autocompact-test', lastModified: Date.now(), currNode: last.id }] });
await post('/api/messages/put', { docs: msgs });
console.log('synthetic chat:', msgs.reduce((n, m) => n + m.content.length, 0), 'characters, about', Math.round(msgs.reduce((n, m) => n + m.content.length, 0) / 3.5), 'tokens');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.goto(`http://127.0.0.1:8123/#/chat/${convId}`);
	await page.reload();
	await page.waitForTimeout(3000);
	const box = page.getByRole('textbox');
	await box.click();
	await box.fill('Reply with only the word pong.');
	await page.keyboard.press('Enter');

	let compaction, reply = '';
	for (let i = 0; i < 120 && !(compaction && reply); i++) {
		await page.waitForTimeout(2000);
		const all = await (await fetch(`${STORE}/api/messages`)).json();
		const mine = all.filter((m) => m.convId === convId);
		compaction = mine.find((m) => m.type === 'compaction' && m.content.trim().length > 0);
		reply = mine.filter((m) => m.role === 'assistant' && m.timestamp > last.timestamp && m.content.trim()).map((m) => m.content).join(' ');
	}
	await page.screenshot({ path: path.join(os.tmpdir(), 'autocompact.png') });
	check('the UI compacted by itself (a compaction node with a summary exists)', Boolean(compaction));
	if (compaction) console.log('summary starts:', compaction.content.slice(0, 160).replace(/\n/g, ' '));
	check('the model answered after it', /pong/i.test(reply));
	const dialog = await page.getByText('exceeds the available context size').count();
	check('no context-size error dialog', dialog === 0);
} finally {
	await app.close();
	await post('/api/messages/delete-where', { field: 'convId', op: 'eq', value: convId });
	await post('/api/conversations/delete', { ids: [convId] });
	fs.rmSync(profile, { recursive: true, force: true });
}
const left = await (await fetch(`${STORE}/api/conversations`)).json();
console.log(left.length, 'conversations left');
process.exit(results.every(Boolean) ? 0 : 1);
