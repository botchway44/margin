// A scheduled job is linked to the chat that made it. REAL Electron app, THROWAWAY store and page (helpers/stack-scripted.mjs);
// only the model is scripted. Chat A: the "model" calls schedule_create -> the store holds the job with parent = chat A (state, not wording).
// Then at 1440, 1024, 768 and 390: the job page links to chat A, chat A shows "Scheduled from this chat (1)", the run chat links back,
// no horizontal overflow, tap targets >= 44px at 390. In the run chat the person asks a question and the request the model receives
// holds the job (id, instructions) and the chat that made it, and an ordinary chat's request holds neither. Last: chat A is deleted ->
// the job is still there, moved to me/jobs with no link to the chat (slice 3c). Then jobs.json is deleted: the Scheduled page offers to restore the jobs
// from their folders, and after the click they are back with their approval. Screenshots of the CHAT AREA only: assets/screenshots/job-chat-link-*.png
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack-scripted.mjs';
import { setViewport } from './helpers/window.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const get = async (p) => (await fetch(STORE + p)).json();
const post = async (p, b) => (await fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).json();
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const wait = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
const shots = process.env.SHOTS || path.join(os.tmpdir(), 'job-chat-link-shots');
const chunk = (obj) => `data: ${JSON.stringify({ id: 'chatcmpl-scripted', object: 'chat.completion.chunk', model: 'scripted', ...obj })}\n\n`;
const requests = []; // every chat request the page sent: { system, last }

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'] });
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 90000 });
	page.setDefaultTimeout(30000);
	await page.waitForTimeout(4000);
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const shot = async (name) => { fs.mkdirSync(shots, { recursive: true }); await page.locator('main').first().screenshot({ path: path.join(shots, name) }).catch(() => page.screenshot({ path: path.join(shots, name) })); };
	const go = async (hash) => {
		const step = Promise.race([page.evaluate((h) => { location.hash = h; location.reload(); }, hash), new Promise((_, no) => setTimeout(() => no(new Error(`navigating to ${hash} did not finish`)), 30000))]);

		await step;
		await page.waitForTimeout(2500);
	};

	await page.route('**/v1/chat/completions', async (route) => {
		const req = route.request();
		let body = {};
		try { body = JSON.parse(req.postData() || '{}'); } catch { /* not json */ }
		if (req.method() !== 'POST' || body.n_predict === 0) return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
		const messages = body.messages ?? [];
		const text = (m) => (typeof m?.content === 'string' ? m.content : JSON.stringify(m?.content ?? ''));
		const users = messages.filter((m) => m.role === 'user');
		const last = text(users[users.length - 1] ?? {});
		requests.push({ system: messages.filter((m) => m.role === 'system').map(text).join('\n'), last });
		const afterTool = messages[messages.length - 1]?.role === 'tool';
		const makeJob = last.includes('MAKE-JOB') && !afterTool;
		const delta = makeJob
			? { role: 'assistant', content: '', tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'schedule_create', arguments: JSON.stringify({ name: 'Daily words', prompt: 'Teach me five Spanish words about food', schedule: 'every 6h' }) } }] }
			: { role: 'assistant', content: afterTool ? 'The job is set up.' : 'Noted.' };
		await route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: chunk({ choices: [{ index: 0, delta, finish_reason: null }] }) + chunk({ choices: [{ index: 0, delta: {}, finish_reason: makeJob ? 'tool_calls' : 'stop' }], timings: { prompt_n: 10, predicted_n: 5 } }) + 'data: [DONE]\n\n' });
	});

	// 1. chat A: the model makes a job
	await setViewport(app, page, 1440, 900);
	const box = page.getByRole('textbox');
	await box.click();
	await box.fill('MAKE-JOB spanish words');
	await page.keyboard.press('Enter');
	const job = await wait(async () => (await get('/api/schedule')).jobs?.find((j) => j.name === 'Daily words'));
	const builtIn = (await get('/api/schedule')).jobs.find((j) => j.system);
	check('1a: the built-in job has no parent', builtIn?.parent === null);
	check('1: the job exists in the store', Boolean(job));
	const chatA = await wait(async () => (await get('/api/conversations')).find((c) => !c.scheduledRun));
	check('1b: the job record holds the chat that made it (state)', Boolean(job && chatA) && job.parent === chatA.id);
	check('1c: the store lists the title of that chat', job.parentTitle === chatA.name);
	await page.waitForTimeout(3000);

	// a run record, so the job has a run to open as a chat
	const started = Math.floor(Date.now() / 1000) - 60;
	const runs = path.join(DATA, 'schedule', 'runs', job.id);
	fs.mkdirSync(runs, { recursive: true });
	fs.writeFileSync(path.join(runs, `${started * 1000}.json`), JSON.stringify({ job: job.id, started, finished: started + 20, status: 'ok', trigger: 'manual', answer: 'Manzana, pan, queso, leche, arroz.', error: '', steps: [] }));

	let runChatId = '';
	for (const width of [1440, 1024, 768, 390]) {
		await setViewport(app, page, width, 900);

		// the job page links to chat A
		await go(`#/scheduled/${job.id}`);
		const link = page.getByTestId('parent-chat-link');
		await link.waitFor({ timeout: 20000 });
		check(`2@${width}: the job page links to chat A (state)`, (await link.getAttribute('data-parent-id')) === chatA.id);
		check(`2b@${width}: no horizontal overflow on the job page`, await noOverflow());
		if (width === 390) check('2c@390: the link is a tap target of at least 44px', (await link.boundingBox()).height >= 44);
		if (width === 1440 || width === 390) await shot(`job-chat-link-job-${width}.png`);

		// the Scheduled list says where each job came from
		await go('#/scheduled');
		await page.locator(`[data-testid=scheduled-card][data-job=${job.id}]`).waitFor({ timeout: 20000 });
		check(`3@${width}: the Scheduled list row carries its parent (state)`, (await page.locator(`[data-testid=scheduled-card][data-job=${job.id}]`).getAttribute('data-parent')) === chatA.id);
		check(`3b@${width}: no horizontal overflow on the list`, await noOverflow());

		// chat A lists its job
		await go(`#/chat/${chatA.id}`);
		const line = page.getByTestId('chat-jobs-line');
		await line.waitFor({ timeout: 20000 });
		check(`4@${width}: chat A shows "Scheduled from this chat (1)" (state)`, (await line.getAttribute('data-count')) === '1' && /\(1\)/.test(await line.innerText()));
		check(`4b@${width}: no horizontal overflow in chat A`, await noOverflow());
		if (width === 390) check('4c@390: that line is a tap target of at least 44px', (await page.getByTestId('chat-jobs-link').boundingBox()).height >= 44);
		if (width === 1440 || width === 390) await shot(`job-chat-link-chat-${width}.png`);
		await page.getByTestId('chat-jobs-link').click();
		await page.waitForURL(new RegExp(`#/scheduled/${job.id}`), { timeout: 20000 });
		check(`4d@${width}: the line opens the job page`, true);

		// the run chat links back
		await page.getByTestId('history-run').first().click();
		await page.waitForURL(/#\/chat\/sched-/, { timeout: 20000 });
		runChatId = decodeURIComponent(page.url().split('#/chat/')[1]);
		const back = page.getByTestId('parent-chat-link');
		await back.waitFor({ timeout: 20000 });
		check(`5@${width}: the run chat links back to chat A (state)`, (await back.getAttribute('data-parent-id')) === chatA.id);
		check(`5b@${width}: no horizontal overflow in the run chat`, await noOverflow());
		if (width === 1440 || width === 390) await shot(`job-chat-link-run-${width}.png`);
		await back.click();
		await page.waitForURL(new RegExp(`#/chat/${chatA.id}`), { timeout: 20000 });
		check(`5c@${width}: the link opens chat A`, true);
	}

	// the person asks about the run: the request the model gets holds the job and its parent chat
	await setViewport(app, page, 1440, 900);
	await go(`#/chat/${runChatId}`);
	const ask = page.getByRole('textbox');
	await ask.click();
	await ask.fill('WHY-RUN what were you told to do?');
	await page.keyboard.press('Enter');
	const asked = await wait(() => requests.find((r) => r.last.includes('WHY-RUN')));
	check('6: the run chat request holds the job id, its instructions and the parent chat id', Boolean(asked) && asked.system.includes(job.id) && asked.system.includes('Teach me five Spanish words about food') && asked.system.includes(chatA.id));
	check('6b: ...and the parent chat title', Boolean(asked) && asked.system.includes(chatA.name));
	const runChat = (await get('/api/conversations')).find((c) => c.id === runChatId);
	check('6c: the run chat record names its parent (state)', runChat?.scheduledRun?.parentConvId === chatA.id);
	await page.waitForTimeout(2500);
	// an ordinary chat never carries the job block
	await go('#/');
	const fresh = page.getByRole('textbox');
	await fresh.click();
	await fresh.fill('PLAIN-CHAT hello');
	await page.keyboard.press('Enter');
	const plain = await wait(() => requests.find((r) => r.last.includes('PLAIN-CHAT')));
	check('7: an ordinary chat request holds no job block', Boolean(plain) && !plain.system.includes('This chat is one run of a scheduled job') && !plain.system.includes(job.id));
	await page.waitForTimeout(2500);

	// the job's folder is inside chat A, and describes itself (state)
	// chats live in their workspace's folder (workspaces/<ws>/chats/<chat>, chatdirs.py); 7b proves the finder can see a job there, 8a relies on that
	const jobIn = (chat, id) => (fs.existsSync(path.join(DATA, 'workspaces')) ? fs.readdirSync(path.join(DATA, 'workspaces')) : []).map((ws) => path.join(DATA, 'workspaces', ws, 'chats', chat, 'jobs', id)).find((p) => fs.existsSync(p));
	const inChat = path.join(jobIn(chatA.id, job.id) ?? path.join(DATA, 'no-such-folder'), 'job.json');
	check('7b: the job lives inside its chat\'s folder with its own job.json (state)', fs.existsSync(inChat) && JSON.parse(fs.readFileSync(inChat, 'utf8')).parent === chatA.id);

	// deleting chat A keeps the job: it moves to me/jobs and loses only the link
	await post('/api/conversations/delete', { ids: [chatA.id] });
	const kept = (await get('/api/schedule')).jobs.find((j) => j.id === job.id);
	check('8: the job survives the delete, with no parent (state)', Boolean(kept) && kept.parent === null);
	check('8a: its folder moved to me/jobs and left the chat (state)', fs.existsSync(path.join(DATA, 'me', 'jobs', job.id, 'job.json')) && !jobIn(chatA.id, job.id));
	for (const width of [1440, 390]) {
		await setViewport(app, page, width, 900);
		await go(`#/scheduled/${job.id}`);
		await page.getByRole('heading', { name: 'Daily words' }).first().waitFor({ timeout: 20000 });
		check(`8b@${width}: the job page shows no chat link any more (state)`, (await page.getByTestId('parent-chat').count()) === 0 && (await page.getByTestId('parent-chat-link').count()) === 0);
		check(`8c@${width}: no horizontal overflow`, await noOverflow());
	}

	// jobs.json is lost: the Scheduled page offers to restore the jobs from their folders
	const before = (await get('/api/schedule')).jobs.map((j) => ({ id: j.id, approved: j.approved, parent: j.parent })).sort((x, y) => x.id.localeCompare(y.id));
	fs.rmSync(path.join(DATA, 'schedule', 'jobs.json'));
	for (const width of [1440, 1024, 768, 390]) {
		await setViewport(app, page, width, 900);
		await go('#/scheduled');
		const offer = page.getByTestId('scheduled-restore');
		await offer.waitFor({ timeout: 20000 });
		check(`9@${width}: the empty list offers a restore and counts the folders (state)`, Number(await offer.getAttribute('data-count')) === before.length && (await page.getByTestId('scheduled-empty').count()) === 0);
		check(`9b@${width}: no horizontal overflow`, await noOverflow());
		if (width === 390) check('9c@390: the Restore button is a tap target of at least 44px', (await page.getByTestId('scheduled-restore-button').boundingBox()).height >= 44);
		if (width === 1440 || width === 390) await shot(`job-folders-restore-${width}.png`);
		if (width !== 390) continue;
		await page.getByTestId('scheduled-restore-button').click();
		await page.locator('[data-testid=scheduled-card]').first().waitFor({ timeout: 20000 }).catch(async (error) => { console.log('restore page said:', (await page.locator('body').innerText()).slice(0, 600)); throw error; });
		const after = (await get('/api/schedule')).jobs.map((j) => ({ id: j.id, approved: j.approved, parent: j.parent })).sort((x, y) => x.id.localeCompare(y.id));
		check('9d: the same jobs are back with the same parents and approval (state)', JSON.stringify(after) === JSON.stringify(before));
		check('9e: the offer is gone once the jobs are back (state)', (await page.getByTestId('scheduled-restore').count()) === 0);
		check('9f@390: no horizontal overflow after restoring', await noOverflow());
	}
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close().catch(() => {});
	fs.rmSync(profile, { recursive: true, force: true });
	console.log(results.every(Boolean) ? `ALL ${results.length} OK` : `${results.filter((x) => !x).length} FAILED of ${results.length}`);
	process.exit(results.every(Boolean) ? 0 : 1);
}
