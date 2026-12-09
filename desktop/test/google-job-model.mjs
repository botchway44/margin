// The REAL model sets up an email-watching job with the right options: the owner's account granted to the google connector in access, report only
// when something is noticed, and NOT the signed-in browser. The job is left unapproved (so it never runs) and deleted at the end.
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
const target = (await get('/api/google/accounts')).accounts[0].email;
const existing = new Set((await get('/api/conversations')).map((c) => c.id));
const jobsBefore = new Set((await get('/api/schedule')).jobs.map((j) => j.id));
const prefsBefore = (await get('/api/prefs')).items;
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'))}`] });
const mine = async () => (await get('/api/schedule')).jobs.filter((j) => !jobsBefore.has(j.id));
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(5000);
	const box = page.getByRole('textbox');
	await box.click();
	await box.fill(`Set up a scheduled job called "Gmail urgent watch" that runs every 30 minutes, checks the Gmail of ${target} for anything urgent (an interview, a deadline, a security problem) and notifies me only when it finds something. Use the right options for reading my Google mail.`);
	await page.keyboard.press('Enter');
	let job;
	for (let i = 0; i < 90 && !job; i++) {
		await page.waitForTimeout(2000);
		const allow = page.getByRole('button', { name: 'Allow once' });
		if (await allow.count()) await allow.first().click().catch(() => {});
		job = (await mine())[0];
	}
	console.log('        job:', JSON.stringify(job && { name: job.name, schedule: job.schedule, access: job.access, report: job.report, approved: job.approved }));
	check('1: the model created the job', Boolean(job));
	check(`2: it granted the account ${target} to the google connector`, Boolean(job) && (job.access || []).some((g) => g.connector === 'google' && g.accounts.includes(target)));
	check('3: it did not ask for the signed-in browser (the connector is the right tool)', Boolean(job) && !(job.access || []).some((g) => g.connector === 'signed_in_browser'));
	check('4: it reports only when something is noticed', Boolean(job) && job.report === 'when_noticed');
	check('5: it is not approved yet, so it cannot run until the owner approves', Boolean(job) && job.approved === false);
	check('6: every 30 minutes', Boolean(job) && /30\s*m|\*\/30|every 30/i.test(job.schedule));
	check('7: the prompt tells the run what to look for', Boolean(job) && /interview|deadline|urgent/i.test(job.prompt));
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close();
	for (const j of await mine()) await post('/api/schedule/delete', { id: j.id });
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
