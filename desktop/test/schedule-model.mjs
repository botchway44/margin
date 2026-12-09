// Scheduling with the REAL model and the real app: the model must create a job from a plain request, the job must
// wait for approval, the person (this script, clicking on the job's page under Scheduled) approves it, runs it, reads its
// report and deletes it.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const get = async (p) => (await fetch(STORE + p)).json();
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const jobs = async () => (await get('/api/schedule')).jobs;
const before = new Set((await jobs()).map((j) => j.id));
const existing = new Set((await get('/api/conversations')).map((c) => c.id));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
const mine = async () => {
	const convs = (await get('/api/conversations')).filter((c) => !existing.has(c.id));
	const all = await get('/api/messages');
	return convs.flatMap((c) => all.filter((m) => m.convId === c.id)).sort((a, b) => a.timestamp - b.timestamp);
};
const replies = async (since) => (await mine()).filter((m) => m.role === 'assistant' && m.type === 'text' && m.timestamp >= since - 500).map((m) => m.content).join(' ');
const newJobs = async () => (await jobs()).filter((j) => !before.has(j.id));
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(5000);
	const box = page.getByRole('textbox');
	await box.click();
	await box.fill('Please schedule a job called "Sandbox clock" that runs every day at 9:30 in the morning. When it runs it should use the sandbox to run the command `echo CLOCK_$((20+22))` and report what the command printed.');
	const t = Date.now();
	await page.keyboard.press('Enter');
	for (let i = 0; i < 200; i++) {
		await page.waitForTimeout(2000);
		const a = page.getByRole('button', { name: 'Allow once' });
		if (await a.count()) await a.first().click().catch(() => {});
		if ((await newJobs()).length && (await replies(t)).length > 40) break;
	}
	await page.waitForTimeout(4000);
	const made = await newJobs();
	console.log('        job:', JSON.stringify(made.map((j) => ({ name: j.name, schedule: j.schedule, approved: j.approved, prompt: j.prompt.slice(0, 120) }))));
	check('1a: the model created exactly one job from the plain request', made.length === 1);
	const job = made[0];
	check('1b: with a 9:30 daily schedule', /^30 9 \* \* \*$/.test(job.schedule) || /^30 9 \* \* (\*|0-6|1-7)$/.test(job.schedule));
	check('1c: the prompt carries the command it must run', /CLOCK_\$\(\(20\+22\)\)|echo CLOCK/.test(job.prompt));
	check('1d: it is NOT approved and has no next run: it will not run on its own', job.approved === false && job.nextRun === null);
	check('1e: and the model told the person to approve it', /approve|approval/i.test(await replies(t)));

	// 2. the real panel
	await page.evaluate((id) => { location.hash = `#/scheduled/${id}`; location.reload(); }, job.id);
	await page.waitForTimeout(4000);
	check('2a: the job page shows the job waiting for approval', (await page.getByText(job.name, { exact: false }).count()) > 0 && (await page.getByText('Waiting for your approval').count()) > 0);
	// the native macOS dialog cannot be clicked from a script: answer it through the test hook, as the person would
	await app.evaluate(() => { global.__scheduleDialog = null; global.__desktop.scheduleJobs.setConfirm(async (info) => { global.__scheduleDialog = info; return true; }); });
	await page.getByRole('button', { name: 'Approve...', exact: true }).first().click();
	await page.waitForTimeout(2500);
	const approved = (await jobs()).find((j) => j.id === job.id);
	const shownDialog = await app.evaluate(() => global.__scheduleDialog);
	check('2a2: the native dialog showed the real prompt and schedule', Boolean(shownDialog) && shownDialog.detail.includes('CLOCK_') && shownDialog.detail.includes('Every day at 09:30'));
	check('2b: pressing Approve approved it (signed by the app) and gave it a next run', approved.approved === true && approved.nextRun > Date.now() / 1000);
	await page.getByRole('button', { name: 'Run now', exact: true }).first().click();
	let done;
	for (let i = 0; i < 150; i++) {
		await page.waitForTimeout(2000);
		done = (await jobs()).find((j) => j.id === job.id);
		if (done.runs >= 1 && !done.running) break;
	}
	check('2c: Run now ran it for real and it finished ok', done.runs >= 1 && done.lastStatus === 'ok');
	const runs = (await get(`/api/schedule/runs?job=${job.id}&full=1`)).runs;
	check('2d: the sandbox command really ran (42 was computed there)', runs[0].steps.some((s) => s.tool === 'sandbox_run' && /CLOCK_42/.test(s.result)));
	await page.getByTestId('history-run').first().click();
	await page.waitForURL(/#\/chat\//, { timeout: 20000 });
	await page.waitForTimeout(2500);
	check('2e: the run opens as a chat that shows the report', (await page.getByText('CLOCK_42').count()) > 0);
	await page.evaluate((id) => { location.hash = `#/scheduled/${id}`; location.reload(); }, job.id);
	await page.getByTestId('delete-job').waitFor({ timeout: 20000 });
	await page.getByTestId('delete-job').click();
	await page.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }).click();
	await page.waitForTimeout(2500);
	check('2f: Delete removed it', !(await jobs()).some((j) => j.id === job.id));

	// 3. a WATCH job: the model sets it up, the run itself decides whether to tell the person, and the app shows it
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(4000);
	await box.click();
	await box.fill('Please set up a watch job called "Example watcher" that runs every 2 hours. Each time it should open https://example.com in the browser and, ONLY if the page text contains the words "documentation examples", tell me about it right away with notify_me (title "Example Domain seen"). Use the "when_noticed" report mode so I only hear from it when it sees that.');
	const t3 = Date.now();
	await page.keyboard.press('Enter');
	for (let i = 0; i < 200; i++) {
		await page.waitForTimeout(2000);
		const a = page.getByRole('button', { name: 'Allow once' });
		if (await a.count()) await a.first().click().catch(() => {});
		if ((await newJobs()).length && (await replies(t3)).length > 40) break;
	}
	const watch = (await newJobs())[0];
	console.log('        watch job:', JSON.stringify(watch && { name: watch.name, schedule: watch.schedule, report: watch.report }));
	check('3a: the model made a watch job in when_noticed mode on a 2-hour schedule', Boolean(watch) && watch.report === 'when_noticed' && /^(0 \*\/2 \* \* \*|every 2h|\d+ \*\/2 \* \* \*|0 0-23\/2 \* \* \*)$/.test(watch.schedule));
	await fetch(STORE + '/api/updates/clear', { body: JSON.stringify({ all: true }), headers: { 'content-type': 'application/json' }, method: 'POST' });
	await page.evaluate((id) => { location.hash = `#/scheduled/${id}`; location.reload(); }, watch.id);
	await page.waitForTimeout(4000);
	await page.getByRole('button', { name: 'Approve...', exact: true }).first().click();
	await page.waitForTimeout(2500);
	await page.getByRole('button', { name: 'Run now', exact: true }).first().click();
	let alert;
	for (let i = 0; i < 150; i++) {
		await page.waitForTimeout(2000);
		alert = (await get('/api/updates')).items.find((x) => x.kind === 'alert');
		if (alert) break;
	}
	console.log('        alert:', JSON.stringify(alert && { title: alert.title, body: alert.body.slice(0, 100) }));
	check('3b: the unattended run SAW the heading and told the person (notify_me reached the inbox)', Boolean(alert) && /Example Domain/i.test(alert.title + alert.body));
	await page.waitForTimeout(36000); // the page and the desktop app both poll every 30 seconds
	const pill = page.locator('button[aria-label*="unread updates"]');
	check('3c: the app shows the unread number without being asked', (await pill.count()) > 0);
	await pill.first().click();
	await page.waitForTimeout(2000);
	check('3d: opening it shows the update', (await page.getByText('Example Domain seen', { exact: false }).count()) > 0);
	const note = await app.evaluate(() => global.__desktop.scheduleJobs.notifications.map((n) => ({ title: n.title, shown: n.shown })));
	check('3e: and the desktop app sent a native notification for it', note.some((n) => /Example Domain/i.test(n.title) && n.shown));
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	for (const j of process.env.KEEP_JOBS ? [] : await newJobs()) await fetch(STORE + '/api/schedule/delete', { body: JSON.stringify({ id: j.id }), headers: { 'content-type': 'application/json' }, method: 'POST' });
	// the chats this test made are removed again, so the person's chat list is left as it was
	const send = (p, b) => fetch(STORE + p, { body: JSON.stringify(b), headers: { 'content-type': 'application/json' }, method: 'POST' });
	for (const c of await get('/api/conversations')) {
		if (existing.has(c.id)) continue;
		await send('/api/messages/delete-where', { field: 'convId', op: 'eq', value: c.id });
		await send('/api/conversations/delete', { ids: [c.id] });
	}
	await app.close();
}
const passed = results.filter(Boolean).length;
console.log(`${passed}/${results.length}`);
process.exit(passed === results.length ? 0 : 1);
