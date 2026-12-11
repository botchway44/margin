// End-to-end test against the REAL servers (run.sh must be up) and the REAL model.
//   node test/e2e.mjs
// It opens a throw-away project, asks the model to read a file in it, approves the tool, and checks
// the answer holds a code word that exists only in that file. It deletes its own conversation.
import { electron } from './helpers/launch.mjs';
import { mainWindow } from './helpers/window.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-e2e-'));
const word = `PELICAN-${Math.floor(1000 + Math.random() * 9000)}`;
const question = `E2E: read notes/answer.txt with your file tool and tell me the launch code word. ${word.slice(0, 3)}`;

fs.mkdirSync(path.join(proj, 'notes'));
fs.writeFileSync(path.join(proj, 'notes', 'answer.txt'), `The launch code word is ${word}.\n`);
fs.writeFileSync(path.join(proj, 'AGENTS.md'), '# Zebra project\nThe project is called Zebra.\n');

const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir] });
const results = [];
const check = (name, ok) => (results.push([name, ok]), console.log(ok ? 'ok  ' : 'FAIL', name));

try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });

	const folder = await app.evaluate((_e, p) => global.__desktop.setWorkspace(p), proj);
	check('the app opens the folder', fs.realpathSync(folder) === fs.realpathSync(proj));

	const stored = await (await fetch(`${STORE}/api/workspace/remembered`)).json();
	check('the store describes it (map + AGENTS.md)', stored.text.includes('answer.txt') && stored.text.includes('Zebra'));
	check('the window title names the folder', (await mainWindow(app)('return w.getTitle();')).includes(path.basename(proj)));

	await page.waitForLoadState('load');
	const box = page.getByRole('textbox');
	await box.click();
	await box.fill(question);
	await page.keyboard.press('Enter');

	await page.getByRole('button', { name: 'Allow once' }).click({ timeout: 180000 });

	// Poll the store for the finished answer instead of reading the page.
	let reply = '';
	let found = false;
	for (let i = 0; i < 90 && !reply.includes(word); i++) {
		await page.waitForTimeout(2000);
		const convs = await (await fetch(`${STORE}/api/conversations`)).json();
		const conv = convs.find((c) => c.cwd && fs.realpathSync(c.cwd) === fs.realpathSync(proj));
		if (!conv) continue;
		found = true;
		const msgs = await (await fetch(`${STORE}/api/messages`)).json();
		reply = msgs.filter((m) => m.convId === conv.id && m.role === 'assistant').map((m) => m.content).join('\n');
	}
	check('the new chat started in the opened folder (its cwd is the folder)', found);
	check(`the model read the file with its tool and answered ${word}`, reply.includes(word));
} finally {
	// Clean up the conversation this test made, by its folder, never anything else.
	const convs = await (await fetch(`${STORE}/api/conversations`)).json();
	for (const c of convs.filter((c) => c.cwd && c.cwd.includes(path.basename(proj)))) {
		await fetch(`${STORE}/api/messages/delete-where`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ field: 'convId', op: 'eq', value: c.id }) });
		await fetch(`${STORE}/api/conversations/delete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids: [c.id] }) });
	}
	const token = (await (await fetch(`${STORE}/api/ui-token`, { headers: { Origin: process.env.LLAMA_UI_URL || 'http://127.0.0.1:8123', 'Sec-Fetch-Site': 'same-origin' } })).json()).token;
	if (!(await fetch(`${STORE}/api/workspace`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-margin-ui': token }, body: JSON.stringify({ path: null }) })).ok) throw new Error('clearing the opened folder failed: the owner\'s store may still point at a test folder');
	await app.close();
	fs.rmSync(proj, { recursive: true, force: true });
}
process.exit(results.every(([, ok]) => ok) ? 0 : 1);
