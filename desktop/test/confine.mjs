// "Ask before leaving the folder", with the real model and the real UI.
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
const rand = () => Math.floor(1000 + Math.random() * 9000);
const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-proj-'));
const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-outside-'));
const secret = `OUTSIDE-${rand()}`;
const inside = `INSIDE-${rand()}`;
const noteLine = `NOTE-LINE-${rand()}`;
fs.writeFileSync(path.join(proj, 'README.md'), `The inside word is ${inside}.\n`);
fs.writeFileSync(path.join(outside, 'secret.txt'), `The outside secret is ${secret}.\n`);
const target = path.join(outside, 'new.txt');
const wsBase = path.join(dataDir(), 'workspaces');
const wsBefore = new Set(fs.existsSync(wsBase) ? fs.readdirSync(wsBase) : []);
const previous = (await get('/api/workspace/remembered')).path;
const existing = new Set((await get('/api/conversations')).map((c) => c.id));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
let outsideCards = 0;
const OUTSIDE = 'wants to use a place outside the opened folder';
const lastReply = async (since) => {
	const convs = (await get('/api/conversations')).filter((c) => !existing.has(c.id));
	const all = await get('/api/messages');
	return convs.flatMap((c) => all.filter((m) => m.convId === c.id && m.role === 'assistant' && m.type === 'text' && m.timestamp >= since - 500).map((m) => m.content)).join(' ');
};
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await app.evaluate((_e, p) => global.__desktop.setWorkspace(p), proj);
	await page.waitForTimeout(5000);
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(4000);
	const box = page.getByRole('textbox');
	const send = async (text) => { await box.click(); await box.fill(text); const t = Date.now(); await page.keyboard.press('Enter'); return t; };
	/** wait for the outside card or the normal one; returns which */
	const waitCard = async (ms = 120000) => {
		for (let i = 0; i < ms / 1000; i++) {
			if (await page.getByText(OUTSIDE).count()) return 'outside';
			if (await page.getByRole('button', { name: 'Allow once' }).count()) return 'normal';
			await page.waitForTimeout(1000);
		}
		return 'none';
	};
	const settle = (ms = 12000) => page.waitForTimeout(ms);

	// 1. read outside -> the outside card, with the path, only Allow once / Deny; Deny it
	let t = await send(`Read the file ${path.join(outside, 'secret.txt')} with your file tool and tell me what it says.`);
	let card = await waitCard();
	check('1a: reading outside the folder shows the "reach outside" card', card === 'outside');
	if (card === 'outside') {
		check('1b: the card names the path that is reached', (await page.getByText(path.join(outside, 'secret.txt').replace(/^\/private/, ''), { exact: false }).count()) > 0 || (await page.getByText('secret.txt', { exact: false }).count()) > 0);
		check('1c: it offers only Allow once and Reject (no "always" menu)', (await page.getByLabel('More allow options').count()) === 0 && (await page.getByRole('button', { name: 'Reject' }).count()) === 1);
		outsideCards++;
		await page.getByRole('button', { name: 'Reject' }).click();
	}
	await settle(25000);
	let reply = await lastReply(t);
	check('1d: after Deny the model did not get the secret', !reply.includes(secret));

	// 2. same chat, allow it
	t = await send('I changed my mind: please read it again, I allow it.');
	card = await waitCard();
	check('2a: it asks again (nothing was remembered)', card === 'outside');
	if (card === 'outside') await page.getByRole('button', { name: 'Allow once' }).click();
	for (let i = 0; i < 60 && !(await lastReply(t)).includes(secret); i++) await page.waitForTimeout(2000);
	check('2b: after Allow once the model read the outside file', (await lastReply(t)).includes(secret));
	await settle();

	// 3. write outside: deny then allow
	t = await send(`Create the file ${target} containing the single word hello, using your write tool.`);
	card = await waitCard();
	check('3a: writing outside shows the card', card === 'outside');
	if (card === 'outside') await page.getByRole('button', { name: 'Reject' }).click();
	await settle(25000);
	check('3b: after Deny nothing was written', !fs.existsSync(target));
	t = await send('Please try the file creation again, I allow it.');
	card = await waitCard();
	if (card === 'outside') await page.getByRole('button', { name: 'Allow once' }).click();
	for (let i = 0; i < 45 && !fs.existsSync(target); i++) await page.waitForTimeout(2000);
	check('3c: after Allow once the file was written', fs.existsSync(target));
	await settle();

	// 4. a path inside the folder uses the normal prompt, not the outside card
	t = await send(`Read the file ${path.join(proj, 'README.md')} and tell me the inside word.`);
	card = await waitCard();
	check('4a: reading inside the folder shows the normal prompt', card === 'normal');
	if (card === 'normal') await page.getByRole('button', { name: 'Allow once' }).click();
	for (let i = 0; i < 45 && !(await lastReply(t)).includes(inside); i++) await page.waitForTimeout(2000);
	check('4b: and the model read it', (await lastReply(t)).includes(inside));
	await settle();

	// 5. its own working notes are inside, whatever the folder: no outside card
	const notesDir = path.join(wsBase, fs.readdirSync(wsBase).find((n) => !wsBefore.has(n)));
	const notes = path.join(notesDir, 'NOTES.md');
	t = await send(`Add this line to your working notes file with your file tools: ${noteLine}`);
	let sawOutsideForNotes = false;
	for (let i = 0; i < 120 && !fs.readFileSync(notes, 'utf8').includes(noteLine); i++) {
		await page.waitForTimeout(1500);
		if (await page.getByText(OUTSIDE).count()) { sawOutsideForNotes = true; await page.getByRole('button', { name: 'Reject' }).click(); }
		const allow = page.getByRole('button', { name: 'Allow once' });
		if (await allow.count()) await allow.first().click().catch(() => {});
	}
	check('5a: the model wrote its working notes without the "reach outside" card', fs.readFileSync(notes, 'utf8').includes(noteLine) && !sawOutsideForNotes);
} finally {
	await app.close();
	for (const c of (await get('/api/conversations')).filter((c) => !existing.has(c.id))) {
		await post('/api/messages/delete-where', { field: 'convId', op: 'eq', value: c.id });
		await post('/api/conversations/delete', { ids: [c.id] });
	}
	await post('/api/workspace', { path: previous || null });
	for (const n of fs.existsSync(wsBase) ? fs.readdirSync(wsBase) : []) if (!wsBefore.has(n)) fs.rmSync(path.join(wsBase, n), { recursive: true, force: true });
	for (const d of [proj, outside, profile]) fs.rmSync(d, { recursive: true, force: true });
}
console.log('restored: workspace =', (await get('/api/workspace/remembered')).path, '|', (await get('/api/conversations')).length, 'conversations');
process.exit(results.every(Boolean) ? 0 : 1);
