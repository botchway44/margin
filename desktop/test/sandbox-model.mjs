// The sandbox with the REAL model and the real app: the model must use sandbox_run / sandbox_check by itself.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { dataDir } = createRequire(import.meta.url)('../datadir.js');

const dir = path.resolve(import.meta.dirname, '..');
const home = dataDir();
const runsDir = path.join(home, 'sandbox', 'work', '.runs');
const get = async (p) => (await fetch(STORE + p)).json();
const post = (p, b) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const existing = new Set((await get('/api/conversations')).map((c) => c.id));
const runsBefore = new Set(fs.existsSync(runsDir) ? fs.readdirSync(runsDir) : []);
const docker = (...a) => { try { return execFileSync('docker', a, { encoding: 'utf8' }).trim(); } catch { return ''; } };

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
const mine = async () => {
	const convs = (await get('/api/conversations')).filter((c) => !existing.has(c.id));
	const all = await get('/api/messages');
	return { convs, msgs: convs.flatMap((c) => all.filter((m) => m.convId === c.id)).sort((a, b) => a.timestamp - b.timestamp) };
};
const calls = async () => (await mine()).msgs.filter((m) => m.toolCalls).flatMap((m) => JSON.parse(m.toolCalls).map((t) => ({ name: t.function.name, args: t.function.arguments })));
const replies = async (since) => (await mine()).msgs.filter((m) => m.role === 'assistant' && m.type === 'text' && m.timestamp >= since - 500).map((m) => m.content).join(' ');
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(5000);
	const box = page.getByRole('textbox');
	const ask = async (text, done, ms = 300000) => {
		await box.click();
		await box.fill(text);
		const t = Date.now();
		await page.keyboard.press('Enter');
		for (let i = 0; i < ms / 2000; i++) {
			await page.waitForTimeout(2000);
			const a = page.getByRole('button', { name: 'Allow once' });
			if (await a.count()) await a.first().click().catch(() => {});
			if (await done(t)) { await page.waitForTimeout(6000); return t; }
		}
		return t;
	};

	// 1. a plain run, in the foreground
	let t = await ask('Use your sandbox to compute the sum of the squares of the numbers 1 to 1000000 with python, and tell me the number.', async (s) => /333333833333500000|333,333,833,333,500,000/.test(await replies(s)));
	let c = await calls();
	console.log('        tools used:', c.map((x) => x.name).join(', '));
	check('1a: the model used sandbox_run (not the shell on the Mac)', c.some((x) => x.name === 'sandbox_run') && !c.some((x) => x.name === 'exec_shell_command'));
	check('1b: and got the right answer from it', /333333833333500000|333,333,833,333,500,000/.test(await replies(t)));
	check('1c: the sandbox containers now exist in OrbStack', docker('ps', '--format', '{{.Names}}').includes('llama-sandbox') && docker('ps', '--format', '{{.Names}}').includes('llama-sandbox-proxy'));
	const { convs } = await mine();
	check('1d: the chat has a folder of its own recorded', Boolean(convs[0]?.cwd) && /\/\.(margin|llama-ui-lab)\/chats\//.test(convs[0].cwd));
	await page.waitForTimeout(8000);

	// 2. a background job it checks on later
	const before = (await calls()).length;
	t = await ask('In the sandbox, start a BACKGROUND job (background=true) that prints "tick 1", "tick 2" and so on once a second for 10 seconds and then prints ALL-DONE. Do not wait for it inside the command. Then check on it with sandbox_check until it has finished, and tell me its last line.', async (s) => /ALL-DONE/.test(await replies(s)));
	c = (await calls()).slice(before);
	console.log('        tools used:', c.map((x) => `${x.name}${/background/.test(x.args) ? '(bg)' : ''}`).join(', '));
	check('2a: it started the job in the background', c.some((x) => x.name === 'sandbox_run' && /"background":\s*true/.test(x.args)));
	check('2b: and checked on it with sandbox_check', c.some((x) => x.name === 'sandbox_check'));
	check('2c: and reported how it ended (ALL-DONE)', /ALL-DONE/.test(await replies(t)));
	await page.waitForTimeout(8000);

	// 3. noisy output stays short
	t = await ask('In the sandbox run exactly this command and do not pipe or change it: seq 1 30000   Then tell me the last number you can see at the very end of its output.', async (s) => /30000|30,000/.test(await replies(s)));
	const { msgs } = await mine();
	const tool = msgs.filter((m) => m.role === 'tool' && m.content.includes('exit code') && /characters in all/.test(m.content));
	console.log('        longest tool result for the noisy run:', Math.max(0, ...tool.map((m) => m.content.length)), 'characters');
	check('3a: the noisy run came back short (under 3,700 characters) with the log file named', tool.length > 0 && tool.every((m) => m.content.length < 3700 && m.content.includes('/work/.runs/')));
	check('3b: the model still got the right answer', /30000|30,000/.test(await replies(t)));
	await page.waitForTimeout(8000);

	// 4. after a compaction it can still find its jobs by listing them
	await box.click();
	await box.fill('/compact');
	await page.keyboard.press('Enter');
	for (let i = 0; i < 120 && !(await mine()).msgs.some((m) => m.type === 'compaction' && m.content.trim()); i++) await page.waitForTimeout(2000);
	check('4a: the chat was compacted', (await mine()).msgs.some((m) => m.type === 'compaction' && m.content.trim()));
	await page.waitForTimeout(8000);
	const before2 = (await calls()).length;
	t = await ask('Use your sandbox job list (sandbox_check without a job number) and tell me what the command of your very first sandbox job was.', async (s) => /1000000|squares|sum/i.test(await replies(s)) && (await calls()).length > before2);
	c = (await calls()).slice(before2);
	console.log('        tools used after the compaction:', c.map((x) => `${x.name}(${x.args.slice(0, 40)})`).join(', '));
	check('4b: after the compaction it listed its jobs', c.some((x) => x.name === 'sandbox_check' && !/"job"/.test(x.args)));
	check('4c: and found the first command', /1000000|10\*\*6|squares|sum/i.test(await replies(t)));
	console.log('        answer:', (await replies(t)).replace(/\n/g, ' ').slice(0, 200));
} finally {
	await app.close();
	const { convs } = await mine().catch(() => ({ convs: [] }));
	for (const c of convs) {
		await post('/api/messages/delete-where', { field: 'convId', op: 'eq', value: c.id });
		await post('/api/conversations/delete', { ids: [c.id] });
		fs.rmSync(path.join(home, 'chats', c.id), { recursive: true, force: true });
		fs.rmSync(path.join(home, 'episodes', c.id), { recursive: true, force: true });
	}
	for (const n of fs.existsSync(runsDir) ? fs.readdirSync(runsDir) : []) if (!runsBefore.has(n)) fs.rmSync(path.join(runsDir, n), { force: true });
	fs.rmSync(profile, { recursive: true, force: true });
}
console.log('restored:', (await get('/api/conversations')).length, 'conversations | containers:', docker('ps', '--format', '{{.Names}}').split('\n').filter((n) => n.startsWith('llama-sandbox')).join(', '));
process.exit(results.every(Boolean) ? 0 : 1);
