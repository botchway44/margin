// A chat the model's window cannot hold (and our estimate misses): the user sees "This chat is too
// long" with a "Start a new chat" button, and the button opens a new chat. Real UI + real server.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const post = (p, b) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const convId = crypto.randomUUID();
const msgs = [{ id: crypto.randomUUID(), convId, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 100000 }];
for (let i = 0; i < 10; i++) {
	const prev = msgs[msgs.length - 1];
	const m = { id: crypto.randomUUID(), convId, role: i % 2 ? 'assistant' : 'user', type: 'text', content: crypto.randomBytes(3000).toString('hex'), extra: [], parent: prev.id, children: [], timestamp: Date.now() - 90000 + i * 1000 };
	prev.children.push(m.id);
	msgs.push(m);
}
await post('/api/conversations/put', { docs: [{ id: convId, name: 'zz-toolong', lastModified: Date.now(), currNode: msgs.at(-1).id }] });
await post('/api/messages/put', { docs: msgs });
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
	await box.fill('hello');
	await page.keyboard.press('Enter');
	const title = page.getByText('This chat is too long');
	await title.waitFor({ timeout: 60000 });
	check('the dialog says "This chat is too long"', true);
	check('it shows the real numbers', (await page.getByText('Context size:').count()) > 0);
	await page.screenshot({ path: path.join(os.tmpdir(), 'toolong.png') });
	await page.getByRole('button', { name: 'Start a new chat' }).click();
	await page.waitForTimeout(1500);
	check('"Start a new chat" opens a new chat (the address leaves the old chat)', !page.url().includes(convId));
	check('the dialog closed', (await page.getByText('This chat is too long').count()) === 0);
} finally {
	await app.close();
	await post('/api/messages/delete-where', { field: 'convId', op: 'eq', value: convId });
	await post('/api/conversations/delete', { ids: [convId] });
	fs.rmSync(profile, { recursive: true, force: true });
}
console.log((await (await fetch(`${STORE}/api/conversations`)).json()).length, 'conversations left');
process.exit(results.every(Boolean) ? 0 : 1);
