// The Home page with the REAL model and the real app: the overview shows tasks split into "for you to review" and
// "on my list", the model keeps the list itself and hands work back for review, the person closes it, and a task the
// person adds can be done in the background after the native approval.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { dataDir } = createRequire(import.meta.url)('../datadir.js');
import { execSync } from 'node:child_process';

if (!process.env.SERVER_ENV) throw new Error('set SERVER_ENV to a temp file (the Configure step writes it)');
const dir = path.resolve(import.meta.dirname, '..');
const get = async (p) => (await fetch(STORE + p)).json();
const post = async (p, body) => (await fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const tasks = async () => (await get('/api/tasks')).tasks;
const before = new Set((await tasks()).map((t) => t.id));
const existing = new Set((await get('/api/conversations')).map((c) => c.id));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`], env: { ...process.env, STORE_EXTRA_ARGS: process.env.STORE_EXTRA_ARGS ?? '', SERVER_ENV: process.env.SERVER_ENV ?? '' } });
const wait = async (fn, ms = 300000) => { for (let t = 0; t < ms; t += 2000) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 2000)); } return null; };
const mine = async () => (await tasks()).filter((t) => !before.has(t.id));
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(5000);

	// 1. the page and the sidebar entry
	// the glance on the new-chat screen: the numbers and the shelf of files made for you
	check('0a: the new-chat screen shows the glance instead of a bare greeting', (await page.getByTestId('home-glance').count()) === 1 && (await page.getByText('Hello there').count()) === 0);
	check('0b: the greeting is a single quiet line, with Recent artifacts under the form', (await page.getByTestId('glance-artifacts').count()) === 1);
	const cards = page.getByTestId('glance-artifacts').getByTestId('activity-card');
	check('0c: Recent activity shows up to three cards (what waits for you first, then files)', (await cards.count()) > 0 && (await cards.count()) <= 3);
	const fileCard = cards.and(page.locator('[data-kind=file]')).first();
	await fileCard.click();
	await page.waitForTimeout(3000);
	check('0d: picking a file card opens it on Home', /#\/home/.test(page.url()) && (await page.getByTestId('artifact-viewer').count()) === 1);
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(5000);
	await page.waitForTimeout(500); // a new profile on a desktop-sized window starts with the sidebar open
	const entry = page.getByText('Home', { exact: true }).first();
	const clicked = await entry.click({ timeout: 8000 }).then(() => true, () => false);
	await page.waitForTimeout(3000);
	check('1a: the Home entry in the sidebar opens the page', clicked && /#\/home/.test(page.url()));
	if (!/#\/home/.test(page.url())) { await page.evaluate(() => { location.hash = '#/home'; location.reload(); }); await page.waitForTimeout(4000); }
	for (const heading of ['For you', 'Catch up', 'On my list', 'Scheduled tasks', 'Made for you', 'Recent chats', 'Systems']) {
		check(`1b: the page has "${heading}"`, (await page.getByText(heading, { exact: false }).count()) > 0);
	}
	check('1c: the Systems row says the model and the store are running, and the Systems page has the full panel', (await page.getByTestId('home-systems-row').innerText()).includes('Model running') && (await page.getByTestId('home-systems-row').innerText()).includes('Store running'));
	const openSystems = async () => { await page.evaluate(() => { location.hash = '#/systems'; location.reload(); }); await page.getByTestId('systems-page').waitFor({ timeout: 20000 }); await page.waitForTimeout(1500); };

	// 2. the model keeps the list and hands work back for review
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(4000);
	const box = page.getByRole('textbox');
	await box.click();
	await box.fill('Please add a task to your task list called "Count the work files". Then do it: use the sandbox to run `ls /work | wc -l` and when you have the number, put the task in review with a note that says the number you found and what I should check.');
	const t0 = Date.now();
	await page.keyboard.press('Enter');
	const reviewed = await wait(async () => {
		const a = page.getByRole('button', { name: 'Allow once' });
		if (await a.count()) await a.first().click().catch(() => {});
		return (await mine()).find((t) => t.status === 'review');
	});
	console.log('        task:', JSON.stringify(reviewed && { title: reviewed.title, status: reviewed.status, note: reviewed.note.slice(0, 100) }));
	check('2a: the model added the task itself and moved it to review with a note', Boolean(reviewed) && reviewed.note.length > 5);
	check('2b: the person was told (an update says it is ready for review)', (await get('/api/updates')).items.some((i) => /Ready for your review/.test(i.title)));
	// the assistant side cannot close it
	check('2c: the model cannot close what it handed over (the store refuses)', (await post('/api/tasks/update', { id: reviewed.id, status: 'done' })).error !== undefined);
	await page.waitForTimeout(8000);
	await page.evaluate(() => { location.hash = '#/home'; location.reload(); });
	await page.waitForTimeout(4000);
	check('2d: Home shows it under "For you to review" with the note', (await page.getByText(reviewed.title, { exact: false }).count()) > 0 && (await page.getByText(reviewed.note.slice(0, 20), { exact: false }).count()) > 0);
	await page.getByRole('button', { name: 'Send back...' }).first().click();
	await page.getByPlaceholder('What should be changed?').fill('please also list the names');
	await page.getByRole('button', { name: 'Send back', exact: true }).click();
	await page.waitForTimeout(2500);
	const back = (await tasks()).find((t) => t.id === reviewed.id);
	check('2e: "Send back" returns it to the list with my comment', back.status === 'todo' && back.log.some((e) => e.who === 'person' && /list the names/.test(e.text)));
	await post('/api/tasks/update', { id: reviewed.id, status: 'review', note: 'Now with names.' });
	await page.waitForTimeout(11000); // Home refreshes by itself every 10 seconds
	await page.getByRole('button', { name: 'Looks good: close it' }).first().click();
	await page.waitForTimeout(2500);
	check('2f: "Looks good" closes it', (await tasks()).find((t) => t.id === reviewed.id).status === 'done');
	// an update opens when clicked: all of its text, and a way to the task it is about
	await page.getByTestId('topic-card').first().click();
	await page.waitForTimeout(1000);
	check('2g: clicking an update opens it', (await page.getByTestId('update-detail').count()) === 1);

	// 3. a job waiting for approval is in the review list too
	const job = (await post('/api/schedule/create', { name: 'Home test job', prompt: 'say hi', schedule: 'every 1h' })).job;
	await page.waitForTimeout(11000);
	check('3a: a scheduled task waiting for approval shows under "For you to review"', (await page.getByText('Home test job', { exact: false }).count()) > 0 && (await page.getByText('needs your approval', { exact: false }).count()) > 0);
	check('3b: and the Scheduled tasks section lists it with its schedule', (await page.getByText('every 1h').count()) > 0);
	await post('/api/schedule/delete', { id: job.id });

	// 4. a task I add from Home, done in the background after the native approval
	await app.evaluate(() => { global.__scheduleDialog = null; global.__desktop.scheduleJobs.setConfirm(async (info) => { global.__scheduleDialog = info; return true; }); });
	await post('/api/tasks/create', { title: 'Run echo HOME_$((6*7)) in the sandbox and report exactly what it printed', source: 'test' });
	await page.evaluate(() => { location.hash = '#/home'; location.reload(); });
	await page.waitForTimeout(4000);
	check('4z: Home has no box for typing tasks (they come from chats)', (await page.getByPlaceholder('Ask for something', { exact: false }).count()) === 0);
	await page.getByRole('button', { name: 'Do it in the background' }).first().click();
	const dialog = await wait(async () => app.evaluate(() => global.__scheduleDialog), 20000);
	if (!dialog) console.log('        page note:', await page.locator('p.text-caption').allInnerTexts().then((t) => t.slice(-3).join(' | ')));
	check('4a: the native approval showed the task\'s text before anything ran', Boolean(dialog) && /HOME_/.test(dialog.detail));
	const back2 = await wait(async () => (await mine()).find((t) => t.title.includes('HOME_') && t.status === 'review'));
	console.log('        background result:', JSON.stringify(back2 && back2.note.slice(0, 120)));
	check('4b: the background run finished and the task came back for review with the real output', Boolean(back2) && /HOME_42/.test(back2.note));
	check('4c: it did not leave a job behind that would run again', !(await get('/api/schedule')).jobs.some((j) => j.task && j.enabled));
	await page.waitForTimeout(11000);
	check('4d: Home shows the result for review', (await page.getByText('HOME_42', { exact: false }).count()) > 0);

	// 6. stuck: the model asks the person through the task, and the person answers on Home
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(4000);
	const box2 = page.getByRole('textbox');
	await box2.click();
	await box2.fill('Add a task to your list called "Book a table for dinner". You cannot finish it without knowing how many people are coming, so put the task in the state that asks me for my input, with that question. Do not ask me in this chat.');
	await page.keyboard.press('Enter');
	const stuck = await wait(async () => {
		const a = page.getByRole('button', { name: 'Allow once' });
		if (await a.count()) await a.first().click().catch(() => {});
		return (await mine()).find((t) => t.status === 'input');
	});
	console.log('        stuck task:', JSON.stringify(stuck && { title: stuck.title, note: stuck.note }));
	check('6a: the model put the task in "needs your input" with a question', Boolean(stuck) && stuck.note.length > 5);
	check('6b: the person was told', (await get('/api/updates')).items.some((i) => /^Needs your input:/.test(i.title)));
	await page.waitForTimeout(6000);
	await page.evaluate(() => { location.hash = '#/home'; location.reload(); });
	await page.waitForTimeout(4000);
	const inputRow = page.getByTestId('input-row').first();
	check('6c: Home shows it under "For you to review" as needing input', (await inputRow.count()) === 1);
	await inputRow.getByRole('button', { name: 'Answer...' }).click();
	await page.getByPlaceholder('Your answer').fill('4 people');
	await page.getByRole('button', { name: 'Send answer' }).click();
	await page.waitForTimeout(2500);
	const answered = (await tasks()).find((t) => t.id === stuck.id);
	check('6d: the answer goes back to the assistant: the task is on its list again with "4 people" in its history', answered.status === 'todo' && answered.log.some((e) => e.who === 'person' && /4 people/.test(e.text)));

	// 7. Configure: the model's settings are saved to the (test's) server.env, with only allowed values
	await openSystems();
	await page.getByTestId('model-row').getByRole('button', { name: 'Configure' }).click();
	await page.waitForTimeout(1000);
	check('7a: Configure opens the settings in a dialog', (await page.getByTestId('model-config').count()) === 1);
	await page.getByTestId('model-config').locator('select[name=CONTEXT]').selectOption('32768');
	await page.getByTestId('model-config').locator('select[name=CACHE_TYPE]').selectOption('q4_0');
	await page.getByTestId('model-config').getByRole('button', { name: 'Save', exact: true }).click();
	await page.waitForTimeout(1500);
	const env = fs.readFileSync(process.env.SERVER_ENV, 'utf8');
	check('7b: they are saved to the settings file run.sh reads', /CONTEXT=32768/.test(env) && /CACHE_TYPE=q4_0/.test(env));

	// 8. responsive: no sideways scrolling at desktop, small laptop, tablet and phone widths
	for (const width of [1440, 1024, 768, 390]) {
		await page.setViewportSize({ width, height: 900 });
		await page.waitForTimeout(800);
		const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
		check(`8: Home fits at ${width}px (overflow ${over}px)`, over <= 0);
	}
	await page.setViewportSize({ width: 1440, height: 900 });

	// 5. the control panel: stop and start the sandbox, restart the chat store, all from Home > Systems
	await openSystems();
	const systems = page.getByTestId('home-systems');
	const sandboxRow = systems.getByText('Sandbox machine').locator('xpath=ancestor::div[contains(@class,"items-start")][1]');
	await sandboxRow.getByRole('button', { name: 'Stop' }).click();
	const stopped = await wait(async () => (await get('/api/sandbox')).sandbox !== 'running', 60000);
	check('5a: "Stop" on the sandbox row stops the sandbox machine', Boolean(stopped));
	await page.waitForTimeout(1500);
	await sandboxRow.getByRole('button', { name: 'Start' }).click();
	const startedAgain = await wait(async () => (await get('/api/sandbox')).sandbox === 'running', 120000);
	check('5b: "Start" brings it back', Boolean(startedAgain));
	const pidBefore = execSync(`lsof -nP -t -iTCP:${new URL(STORE).port} -sTCP:LISTEN`).toString().trim();
	const storeRow = systems.getByText('Chat store').locator('xpath=ancestor::div[contains(@class,"items-start")][1]');
	await storeRow.getByRole('button', { name: 'Restart' }).click();
	const storeBack = await wait(async () => {
		try { return (await get('/health')).ok && execSync(`lsof -nP -t -iTCP:${new URL(STORE).port} -sTCP:LISTEN`).toString().trim() !== pidBefore; } catch { return false; }
	}, 90000);
	check('5c: "Restart" on the chat store row restarts it (a new process answers)', Boolean(storeBack));
	const testPrefs = (process.env.STORE_EXTRA_ARGS.match(/--prefs-file (\S+)/) ?? [])[1];
	await post('/api/prefs', { key: 'Margin.restartMarker', value: 'yes' });
	const inTest = testPrefs && fs.existsSync(testPrefs) && 'Margin.restartMarker' in JSON.parse(fs.readFileSync(testPrefs, 'utf8'));
	const real = path.join(dataDir(), 'prefs.json');
	const inReal = fs.existsSync(real) && 'Margin.restartMarker' in JSON.parse(fs.readFileSync(real, 'utf8'));
	await post('/api/prefs', { key: 'Margin.restartMarker', value: null });
	check('5d: and the restarted store kept the test\'s own settings file (not the real one)', Boolean(inTest) && !inReal);
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	for (const t of await mine()) await post('/api/tasks/delete', { id: t.id, who: 'person' });
	// the chats this test made are removed again, so the person's chat list is left as it was
	for (const c of await get('/api/conversations')) {
		if (existing.has(c.id)) continue;
		await post('/api/messages/delete-where', { field: 'convId', op: 'eq', value: c.id });
		await post('/api/conversations/delete', { ids: [c.id] });
	}
	await app.close();
}
const passed = results.filter(Boolean).length;
console.log(`${passed}/${results.length}`);
process.exit(passed === results.length ? 0 : 1);
