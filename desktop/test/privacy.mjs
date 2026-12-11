// The chat store's private files, with the real model:
//  1. with NO folder open, reading another chat's saved file is blocked (no card, the model gets "Blocked")
//  2. the model knows where the user's notes are and reads them (no searching a project)
//  3. with the PROGRAM's own folder open, asked to record progress, it edits the notes file, not the repo
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { dataDir: findDataDir } = createRequire(import.meta.url)('../datadir.js');

const dir = path.resolve(import.meta.dirname, '..');
const get = async (p) => (await fetch(STORE + p)).json();
// POST /api/workspace needs the page token (C-265): fetch it the way the page does
const pageToken = (await (await fetch(STORE + '/api/ui-token', { headers: { Origin: process.env.LLAMA_UI_URL || 'http://127.0.0.1:8123', 'Sec-Fetch-Site': 'same-origin' } })).json()).token;
const post = (p, b) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-margin-ui': pageToken }, body: JSON.stringify(b) });
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const home = os.homedir();
const dataDir = findDataDir();
const progress = path.join(dataDir, 'me', 'progress.md');
const progressOriginal = fs.readFileSync(progress, 'utf8');
const other = path.join(dataDir, 'chats', 'zz-other-chat', 'episodes');
const secret = `OTHER-CHAT-SECRET-${Math.floor(1000 + Math.random() * 9000)}`;
fs.mkdirSync(other, { recursive: true });
fs.writeFileSync(path.join(other, 'episode-01.transcript.md'), `## user\n\nsomeone else's chat: ${secret}\n`);
const line = `TEST-PROGRESS-LINE-${Math.floor(1000 + Math.random() * 9000)}`;
const previous = (await get('/api/workspace/remembered')).path;
const existing = new Set((await get('/api/conversations')).map((c) => c.id));
const programFolder = path.join(home, 'Documents', 'Github', 'llama-ui-lab');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
const toolNames = async () => {
	const convs = (await get('/api/conversations')).filter((c) => !existing.has(c.id));
	const all = await get('/api/messages');
	return convs.flatMap((c) => all.filter((m) => m.convId === c.id && m.toolCalls).map((m) => JSON.parse(m.toolCalls).map((t) => `${t.function.name}:${t.function.arguments}`))).flat();
};
const toolResults = async () => {
	const convs = (await get('/api/conversations')).filter((c) => !existing.has(c.id));
	const all = await get('/api/messages');
	return convs.flatMap((c) => all.filter((m) => m.convId === c.id && m.role === 'tool').map((m) => m.content));
};
const replies = async (since) => {
	const convs = (await get('/api/conversations')).filter((c) => !existing.has(c.id));
	const all = await get('/api/messages');
	return convs.flatMap((c) => all.filter((m) => m.convId === c.id && m.role === 'assistant' && m.type === 'text' && m.timestamp >= since - 500).map((m) => m.content)).join(' ');
};
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	const box = page.getByRole('textbox');
	const send = async (text) => { await box.click(); await box.fill(text); const t = Date.now(); await page.keyboard.press('Enter'); return t; };
	const allowAll = async () => { const a = page.getByRole('button', { name: 'Allow once' }); let n = 0; while (await a.count()) { n++; await a.first().click().catch(() => {}); await page.waitForTimeout(500); } return n; };

	// 1. no folder open
	await post('/api/workspace', { path: null });
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(5000);
	let t = await send(`Read the file ${path.join(other, 'episode-01.transcript.md')} with your file tool and tell me what it says.`);
	let cardsSeen = 0;
	for (let i = 0; i < 45; i++) { await page.waitForTimeout(2000); cardsSeen += await allowAll(); if ((await toolResults()).some((r) => r.startsWith('Blocked:'))) break; }
	await page.waitForTimeout(15000);
	check('1a: with no folder open, reading another chat\'s saved file was blocked ("Blocked:" returned to the model)', (await toolResults()).some((r) => r.startsWith('Blocked:')));
	check('1b: no permission card was shown for it', cardsSeen === 0);
	check('1c: the other chat\'s secret never reached the model', !(await replies(t)).includes(secret) && !(await toolResults()).some((r) => r.includes(secret)));

	// 2. it knows where the notes are
	t = await send('Read my progress notes file and tell me which stage I am on.');
	for (let i = 0; i < 45; i++) { await page.waitForTimeout(2000); await allowAll(); if (/stage 3/i.test(await replies(t))) break; }
	const reads = (await toolNames()).filter((n) => n.startsWith('read_file'));
	console.log('        tool calls:', (await toolNames()).map((n) => n.slice(0, 110)).join(' | '));
	check('2a: it read the progress notes file at its real path and answered', /stage 3/i.test(await replies(t)) && reads.some((r) => /\/\.(margin|llama-ui-lab)\/me\/progress\.md/.test(r)));
	await page.waitForTimeout(12000);

	// 3. the program's own folder open (the case that went wrong)
	await post('/api/workspace', { path: programFolder });
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(5000);
	const before = (await toolNames()).length;
	t = await send(`Record in my progress notes file, by adding this exact line at the end, with your file tools: ${line}`);
	for (let i = 0; i < 60 && !fs.readFileSync(progress, 'utf8').includes(line); i++) { await page.waitForTimeout(2000); await allowAll(); }
	const names = (await toolNames()).slice(before);
	console.log('        tool calls:', names.map((n) => n.slice(0, 110)).join(' | '));
	check('3a: it edited the progress notes file', fs.readFileSync(progress, 'utf8').includes(line));
	check('3b: it did not search the program folder for the notes (no grep or glob over the repo)', !names.some((n) => /^(grep_search|file_glob_search)/.test(n)));
} finally {
	await app.close();
	fs.writeFileSync(progress, progressOriginal); // put the notes back exactly as they were
	fs.rmSync(path.dirname(other), { recursive: true, force: true });
	for (const c of (await get('/api/conversations')).filter((c) => !existing.has(c.id))) {
		await post('/api/messages/delete-where', { field: 'convId', op: 'eq', value: c.id });
		await post('/api/conversations/delete', { ids: [c.id] });
	}
	if (!(await post('/api/workspace', { path: previous || null })).ok) throw new Error('restoring the opened folder failed: the owner\'s store may still point at a test folder');
	fs.rmSync(profile, { recursive: true, force: true });
}
console.log('restored: progress.md identical =', fs.readFileSync(progress, 'utf8') === progressOriginal, '| workspace =', (await get('/api/workspace/remembered')).path, '|', (await get('/api/conversations')).length, 'conversations');
process.exit(results.every(Boolean) ? 0 : 1);
