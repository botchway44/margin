// The REAL model, in the real app, with the owner's connected Google accounts (read-only, minimal): does it know it has
// Google tools and use them correctly? It lists the accounts, runs ONE Gmail search limited to 1 result and says only how
// many it found. The chat is deleted at the end; the side panel prefs are restored.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const get = async (p) => (await fetch(STORE + p)).json();
const post = (p, b) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const accounts = (await get('/api/google/accounts')).accounts;
if (!accounts.length) throw new Error('no Google account is connected');
const target = accounts[0].email;
const existing = new Set((await get('/api/conversations')).map((c) => c.id));
const prefsBefore = (await get('/api/prefs')).items;
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'))}`] });
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(5000);
	const box = page.getByRole('textbox');
	await box.click();
	await box.fill(`Use your Google tools, do not guess. First list the Google accounts I connected. Then search the Gmail of ${target} for "security alert" with max_results 1. Tell me ONLY: which accounts are connected, and how many results the search returned. Do not quote any email text.`);
	const asked = Date.now();
	await page.keyboard.press('Enter');
	let reply = '';
	let tools = [];
	for (let i = 0; i < 120; i++) {
		await page.waitForTimeout(2000);
		const allow = page.getByRole('button', { name: 'Allow once' });
		if (await allow.count()) await allow.first().click().catch(() => {});
		const all = (await get('/api/messages')).filter((m) => m.timestamp >= asked - 500 && !existing.has(m.convId));
		tools = all.filter((m) => m.toolCalls).flatMap((m) => JSON.parse(m.toolCalls).map((c) => c.function?.name));
		reply = all.filter((m) => m.role === 'assistant' && m.content).map((m) => m.content).join('\n');
		if (/\bresult/i.test(reply) && tools.includes('gmail_search') && !(await page.getByText('Stop', { exact: true }).count())) break;
	}
	console.log('        tools used:', tools.join(', '));
	console.log('        answer:', reply.replace(/\s+/g, ' ').slice(0, 400));
	check('1: the model called google_accounts', tools.includes('google_accounts'));
	check('2: and gmail_search', tools.includes('gmail_search'));
	check('3: it did not say it has no email tools', !/(don't|do not|can't|cannot|no) (have|see|use)[^.]{0,40}(email|gmail|google) (tool|access|connect)/i.test(reply) && !/nothing[^.]{0,40}email-related/i.test(reply));
	check('4: the answer names the connected accounts', accounts.every((a) => reply.toLowerCase().includes(a.email.split('@')[0].toLowerCase())));
	const gmailCall = (await get('/api/messages')).filter((m) => m.timestamp >= asked - 500 && m.toolCalls).flatMap((m) => JSON.parse(m.toolCalls)).find((c) => c.function?.name === 'gmail_search');
	const args = gmailCall ? JSON.parse(gmailCall.function.arguments || '{}') : {};
	check(`5: it searched the right account (${target}) with a small limit`, args.account === target && Number(args.max_results ?? 20) <= 20);
	check('6: it never opened the browser or a window to do it', !tools.some((t) => /^browser_|^sandbox_/.test(t)));
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close();
	for (const c of await get('/api/conversations')) {
		if (existing.has(c.id)) continue;
		await post('/api/messages/delete-where', { field: 'convId', op: 'eq', value: c.id });
		await post('/api/conversations/delete', { ids: [c.id] });
	}
	const now = (await get('/api/prefs')).items;
	for (const k of new Set([...Object.keys(prefsBefore), ...Object.keys(now)])) if (prefsBefore[k] !== now[k]) await post('/api/prefs', { key: k, value: prefsBefore[k] ?? null });
}
const passed = results.filter(Boolean).length;
console.log(`${passed}/${results.length}`);
process.exit(passed === results.length ? 0 : 1);
