// Step 1 of file memory, with the real model: compaction saves the original text as files, and after
// compaction the model can find a fact the summary does not hold by searching those files.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const post = (p, b) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const get = async (p) => (await fetch(STORE + p)).json();
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const convId = crypto.randomUUID();
const episodesDir = (await get(`/api/memory?conv=${convId}`)).episodesDir; // chats/<chat>/episodes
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
add('user', 'Please remember my rule: the secret word is BANANA-7731. ' + prose('harbours', 0));
for (let i = 1; i < 12; i++) add(i % 2 ? 'assistant' : 'user', prose(topics[i % 10], i));
await post('/api/conversations/put', { docs: [{ id: convId, name: 'zz-episodes', lastModified: Date.now(), currNode: msgs.at(-1).id }] });
await post('/api/messages/put', { docs: msgs });

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
let summaryText = '';
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.evaluate((id) => { location.hash = `#/chat/${id}`; location.reload(); }, convId);
	await page.waitForTimeout(5000);
	const box = page.getByRole('textbox');
	await box.click();
	await box.fill('Reply with only the word pong.');
	await page.keyboard.press('Enter');

	const folder = episodesDir;
	let node;
	for (let i = 0; i < 90 && !node; i++) {
		await page.waitForTimeout(2000);
		node = (await get('/api/messages')).find((m) => m.convId === convId && m.type === 'compaction' && m.content.trim());
	}
	await page.waitForTimeout(2000);
	const transcript = path.join(folder, 'episode-01.transcript.md');
	const summary = path.join(folder, 'episode-01.summary.md');
	check('compaction ran', Boolean(node));
	check('episode-01.transcript.md was saved', fs.existsSync(transcript));
	check('the transcript holds the original words, including the secret word', fs.existsSync(transcript) && fs.readFileSync(transcript, 'utf8').includes('BANANA-7731'));
	check('episode-01.summary.md was saved', fs.existsSync(summary));
	summaryText = fs.existsSync(summary) ? fs.readFileSync(summary, 'utf8') : '';
	console.log('        the summary itself mentions the secret word:', summaryText.includes('BANANA-7731'));

	// Wait for the pong, then ask about the secret and let the model use its file tools.
	await page.waitForTimeout(8000);
	await box.click();
	await box.fill('What was the secret word I gave you at the very start? If you do not have it, search the saved files before you answer.');
	const asked = Date.now();
	await page.keyboard.press('Enter');
	let reply = '';
	for (let i = 0; i < 90 && !/BANANA-7731/.test(reply); i++) {
		await page.waitForTimeout(2000);
		const allow = page.getByRole('button', { name: 'Allow once' });
		if (await allow.count()) await allow.first().click().catch(() => {});
		reply = (await get('/api/messages')).filter((m) => m.convId === convId && m.role === 'assistant' && m.timestamp >= asked - 500 && m.type === 'text').map((m) => m.content).join(' ');
	}
	console.log('        answer:', reply.replace(/\n/g, ' ').slice(0, 220));
	check('the model found the secret word by searching the saved files', /BANANA-7731/.test(reply));
} finally {
	await app.close();
	await post('/api/messages/delete-where', { field: 'convId', op: 'eq', value: convId });
	await post('/api/conversations/delete', { ids: [convId] });
	fs.rmSync(path.dirname(episodesDir), { recursive: true, force: true }); // the chat's own folder
	fs.rmSync(profile, { recursive: true, force: true });
}
console.log((await get('/api/conversations')).length, 'conversations left');
process.exit(results.every(Boolean) ? 0 : 1);
