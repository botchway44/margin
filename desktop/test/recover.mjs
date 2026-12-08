// A message that never got an answer because the context was full.
//   node test/recover.mjs A   chat ends with an unanswered message; type /compact
//                             expected: compacts, sends that message again, model answers, no duplicate
//   (case B, a chat already far over the window, is NOT handled by recovery any more: the user gets
//    "This chat is too long" and starts a new chat. See toolong.mjs.)
// Real servers and real model: run.sh must be up. Deletes its own chat.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const scenario = process.argv[2] || 'A';
const dir = path.resolve(import.meta.dirname, '..');
const post = (p, body) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const id = () => crypto.randomUUID();
const results = [];
const check = (name, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', name));
const QUESTION = 'Reply with only the word pong.';

const words = ['harbours', 'beekeeping', 'volcanoes', 'chess', 'bread', 'railways', 'tides', 'violins', 'glaciers', 'lighthouses'];
const prose = (t) => Array.from({ length: 40 }, (_, n) => `Note ${n} about ${t}: the ${t} of the old world were studied by patient people who wrote careful records and passed their lessons on. `).join('');
const noise = () => crypto.randomBytes(3000).toString('hex'); // 6000 hex characters: many tokens per word
const body = (t) => (scenario === 'B' ? noise() : prose(t));
const count = scenario === 'B' ? 12 : 12;

const convId = id();
const root = { id: id(), convId, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 100000 };
const msgs = [root];
const add = (role, content) => {
	const prev = msgs[msgs.length - 1];
	const m = { id: id(), convId, role, type: 'text', content, extra: [], parent: prev.id, children: [], timestamp: Date.now() - 90000 + msgs.length * 1000 };
	prev.children.push(m.id);
	msgs.push(m);
};
for (let i = 0; i < count; i++) add(i % 2 === 0 ? 'user' : 'assistant', (i % 2 === 0 ? `Tell me about ${words[i % 10]}. ` : '') + body(words[i % 10]));
if (scenario === 'A') {
	add('user', QUESTION);
	add('assistant', ''); // the failed request leaves an empty answer
	// A is "already failed": make sure the earlier part is big enough to need compacting
}
const last = msgs[msgs.length - 1];
const chars = msgs.reduce((n, m) => n + m.content.length, 0);
await post('/api/conversations/put', { docs: [{ id: convId, name: `zz-recover-${scenario}`, lastModified: Date.now(), currNode: last.id }] });
await post('/api/messages/put', { docs: msgs });
console.log(`scenario ${scenario}: ${chars} characters, size estimate ${Math.round(chars / 3.5)} tokens (the compaction trigger is 22,900)`);

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
try {
	const page = await app.firstWindow();
	page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && console.log('[page]', m.text().slice(0, 300)));
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.goto(`http://127.0.0.1:8123/#/chat/${convId}`);
	await page.reload();
	await page.waitForTimeout(3000);
	const box = page.getByRole('textbox');
	await box.click();
	await box.fill(scenario === 'A' ? '/compact' : QUESTION);
	await page.keyboard.press('Enter');
	if (scenario === 'A') await page.keyboard.press('Enter').catch(() => {});

	let compaction, reply = '';
	for (let i = 0; i < 60 && !(compaction && /pong/i.test(reply)); i++) {
		await page.waitForTimeout(2000);
		const mine = (await (await fetch(`${STORE}/api/messages`)).json()).filter((m) => m.convId === convId);
		compaction = mine.find((m) => m.type === 'compaction' && m.content.trim());
		reply = mine.filter((m) => m.role === 'assistant' && m.timestamp > last.timestamp - 1 && m.content.trim() && m.type === 'text').map((m) => m.content).join(' ');
	}
	await page.screenshot({ path: path.join(os.tmpdir(), `recover-${scenario}.png`) });
	const mine = (await (await fetch(`${STORE}/api/messages`)).json()).filter((m) => m.convId === convId);
	check('a compaction node with a summary exists', Boolean(compaction));
	check('the model answered the message (pong)', /pong/i.test(reply));
	check('the question is in the chat once as a live message (no duplicate)', mine.filter((m) => m.role === 'user' && m.type === 'text' && m.content === QUESTION).length === 1);
	check('no context-size error dialog is showing', (await page.getByText('exceeds the available context size').count()) === 0);
} finally {
	await app.close();
	await post('/api/messages/delete-where', { field: 'convId', op: 'eq', value: convId });
	await post('/api/conversations/delete', { ids: [convId] });
	fs.rmSync(profile, { recursive: true, force: true });
}
console.log((await (await fetch(`${STORE}/api/conversations`)).json()).length, 'conversations left');
process.exit(results.every(Boolean) ? 0 : 1);
