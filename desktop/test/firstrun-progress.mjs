// C-90 step 5, in the real app: screen C (progress) and every failure, at 1440, 1024, 768 and 390 wide, with a screenshot of each state.
// A REAL chat store downloads from a fake Hugging Face; a fake llama-server answers /health once a flag file exists (see support/firstrun-world.mjs).
// Scenarios: both models (cancel asks, pause, resume, step 2, checking, starting, ready, the first reply), skip the summary helper, a summary failure,
// offline then retry, a line cut, a bad checksum, low disk (a real small disk image), quit mid-download and resume, the model not starting, another program on the model's port.
// Screenshots: SHOTS=<folder> (default: a folder in the temp directory). Ports 18723/18724, a temp HOME and data folder, the mock keychain (helpers/launch.mjs). Never 8123/8124 or ~/.margin.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { makeWorld, pageTools, portsBusy, killPorts, sleep, UI } from './support/firstrun-world.mjs';

const require = createRequire(import.meta.url);
const { describe } = require('../firstrun/machine');
const SHOTS = process.env.SHOTS || path.join(os.tmpdir(), 'margin-firstrun-progress-shots');
const results = [];
const only = process.argv[2] || '';
const MAC = { ramBytes: 24 * 1024 ** 3, freeDiskBytes: 212 * 1024 ** 3, arch: 'arm64', chip: 'Apple M2' };
const A = 'Margin will set up a model for you';
const STEP1 = /^Step 1 of 2: Downloading Gemma 4 12B$/;
const STEP2 = /^Step 2 of 2: Downloading the summary helper$/;
const MODEL_ON = `http://127.0.0.1:${UI}`;

fs.mkdirSync(SHOTS, { recursive: true });

/** One scenario: a world, the app, the page tools; always cleaned up. */
async function scenario(name, opts, body) {
	if (only && only !== name) return;
	console.log(`\n== ${name}`);
	if (portsBusy()) { console.log('FAIL ports 18723/18724 are busy'); results.push(false); return; }
	const world = await makeWorld(opts);
	let app = null;
	const openApp = world.launch; // (the shared launcher, helpers/launch.mjs, is behind it)

	try {
		app = await openApp();
		const page = await app.firstWindow();
		const t = pageTools(page, results, SHOTS, name);

		await body({ world, app, page, t, relaunch: async () => { await app.close().catch(() => {}); killPorts(); await sleep(1500); app = await openApp(); return app.firstWindow(); } });
	} catch (error) {
		console.log('FAIL', name, error.message);
		results.push(false);
	} finally {
		if (app) await app.close().catch(() => {});
		await world.stop();
		await sleep(500);
	}
}

const toChat = async (t, page, world, label) => {
	fs.writeFileSync(world.flag, 'ok');
	t.check(`${label}: the chat opens when the model answers`, await t.until(async () => page.url().startsWith(MODEL_ON), 40000));
	t.check(`${label}: the first reply arrives from the model`, await t.until(async () => (await page.evaluate(() => document.getElementById('reply')?.textContent ?? '').catch(() => '')).includes('Hello! I am ready.')));
};

// ---------------------------------------------------------------------------------------------------------------------------------------------------

await scenario('both', { chatMiB: 10, summaryMiB: 3, pace: 150 }, async ({ world, page, t }) => {
	t.check('screen A first', await t.onTitle(new RegExp(`^${A}$`)));
	await t.shots('suggest', A);
	await t.click('btn-start');
	t.check('step 1: "Step 1 of 2: Downloading Gemma 4 12B"', await t.onTitle(STEP1));
	await t.until(async () => /\d+ MB of \d+ MB/.test(await t.text()), 20000);
	t.check('step 1 shows bytes and a bar, and offers Pause and Cancel', /MB of \d+ MB/.test(await t.text()) && (await page.locator('[data-testid="firstrun-bar"]').isVisible()) && (await t.buttons()).join() === 'Pause,Cancel');
	await t.shots('downloading-chat', null);
	await t.click('btn-cancel');
	t.check('Cancel asks once: Delete or Keep downloading', await t.onTitle(/^Stop and delete the .* downloaded so far\?$/) && (await t.buttons()).join() === 'Delete,Keep downloading');
	await t.shots('cancel-asks', null);
	await t.click('btn-keep');
	t.check('Keep downloading goes back to the progress', await t.onTitle(STEP1));
	// the keyboard alone: Enter on Cancel opens the question and lands on its title (announced), never on Delete; a second Enter must not delete
	const focusedId = () => page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-testid'));
	await page.locator('[data-testid="btn-cancel"]').focus();
	await page.keyboard.press('Enter');
	t.check('keyboard: Enter on Cancel opens the question and focus goes to its title, not to Delete', await t.onTitle(/^Stop and delete/) && (await focusedId()) === 'firstrun-title');
	t.check('keyboard: the question is announced once in the polite status line', /^Stop and delete/.test(await page.locator('[data-testid="firstrun-status"]').textContent()));
	await page.keyboard.press('Enter');
	await sleep(1500);
	t.check('keyboard: a second Enter deletes nothing (the question is still asked, the download is still there)', /^Stop and delete/.test(await t.title()) && fs.existsSync(world.modelsDir) && fs.readdirSync(world.modelsDir).length > 0);
	t.check('the Delete button has its own testid, never btn-cancel', (await page.locator('[data-testid="btn-delete"]').count()) === 1 && (await page.locator('[data-testid="btn-cancel"]').count()) === 0);
	await t.click('btn-keep');
	t.check('Keep downloading goes back to the progress (focus on the title, not lost)', await t.onTitle(STEP1) && (await focusedId()) === 'firstrun-title');
	await t.click('btn-cancel');
	await t.onTitle(/^Stop and delete/);
	await t.click('btn-delete');
	t.check('Delete stops it and returns to screen A', await t.onTitle(new RegExp(`^${A}$`)));
	const left = () => (fs.existsSync(world.modelsDir) ? fs.readdirSync(world.modelsDir) : []);
	t.check('the partial file is gone from disk', await t.until(async () => left().length === 0, 5000));
	await t.click('btn-start');
	t.check('Download starts again', await t.onTitle(STEP1));
	// the bar says what it is and how far it is; the digits do not jitter
	const barAria = await page.evaluate(() => { const b = document.getElementById('bar'); return [b.getAttribute('aria-labelledby'), b.getAttribute('aria-valuetext'), getComputedStyle(document.querySelector('#lines .line')).fontVariantNumeric]; });
	t.check('the bar has a name (the title), a spoken value, and tabular digits', barAria[0] === 'title' && /^\d+ percent, .* of .*/.test(barAria[1]) && /tabular-nums/.test(barAria[2]));
	await page.locator('[data-testid="btn-pause"]').focus();
	await page.keyboard.press('Enter');
	t.check('Pause by keyboard: focus lands on the title, not on the page body', await t.onTitle(/^Download paused$/) && (await focusedId()) === 'firstrun-title');
	await t.click('btn-resume');
	await t.onTitle(STEP1);
	await t.click('btn-pause');
	t.check('Pause: "Download paused", "It carries on where it stopped", Resume and Cancel', await t.onTitle(/^Download paused$/) && /It carries on where it stopped\./.test(await t.text()) && (await t.buttons()).join() === 'Resume,Cancel');
	await t.shots('paused-chat', 'Download paused');
	await t.click('btn-resume');
	t.check('Resume carries on', await t.onTitle(STEP1));
	t.check('step 2: the summary helper downloads', await t.onTitle(STEP2, 60000) && (await t.buttons()).join() === 'Pause,Skip for now');
	await t.shots('downloading-summary', null);
	await t.click('btn-pause');
	t.check('the helper can be paused too: Resume and Skip for now', await t.onTitle(/^Download paused$/) && (await t.buttons()).join() === 'Resume,Skip for now');
	await t.shots('paused-summary', 'Download paused');
	await t.click('btn-resume');
	// checking: the store verifies a test-size file in milliseconds, so draw what the machine says for it on the real page
	const item = { state: 'checking', id: 'medium', doneBytes: 4 * 1048576, totalBytes: 4 * 1048576, bytesPerSecond: 0, secondsLeft: null, message: '', path: null };
	await t.onTitle(STEP2);
	await t.drawn(describe({ probe: MAC, store: { ...item, summary: { ...item, id: 'summary' } }, ui: { launchResumed: true } }));
	await t.shots('checking', 'Checking the download');
	await page.reload();
	t.check('starting: "Starting the model" with the seconds so far', await t.onTitle(/^Starting the model$/, 60000) && /\d+ seconds? so far\./.test(await t.text()));
	await t.shots('starting', 'Starting the model');
	const ready = describe({ probe: MAC, store: { ...item, state: 'done', summary: { ...item, id: 'summary', state: 'done' } }, ui: { launchResumed: true, modelHealth: 'up' } });
	await t.drawn(ready);
	await t.shots('ready', 'Your model is ready');
	await page.reload();
	await toChat(t, page, world, 'both');
	await page.setViewportSize({ width: 390, height: 800 });
	await page.screenshot({ path: path.join(SHOTS, 'both-first-reply-390.png') });
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.screenshot({ path: path.join(SHOTS, 'both-first-reply-1440.png') });
});

const toStep2 = async (t) => { await t.click('btn-start'); return t.onTitle(STEP2, 60000); };

await scenario('skip-summary', { chatMiB: 2, summaryMiB: 4, pace: 150 }, async ({ world, page, t }) => {
	t.check('skip: step 2 reached', await t.onTitle(new RegExp(`^${A}$`)) && (await toStep2(t)));
	await t.click('btn-skip');
	t.check('Skip for now: "The summary helper did not download" and Continue', await t.onTitle(/^The summary helper did not download$/) && (await t.buttons()).join() === 'Continue' && /use the chat model for summaries/.test(await t.text()));
	await t.shots('summary-skipped', 'The summary helper did not download');
	await t.click('btn-continue');
	t.check('Continue starts the model', await t.onTitle(/^Starting the model$/, 30000));
	await toChat(t, page, world, 'skip');
});

await scenario('summary-failure', { chatMiB: 2, summaryMiB: 2, pace: 40 }, async ({ world, page, t }) => {
	world.hf.set({ wrong: ['helper.gguf'] });
	await t.onTitle(new RegExp(`^${A}$`));
	await t.click('btn-start');
	t.check('a summary download that does not match: the helper-failed screen with Continue only', await t.onTitle(/^The summary helper did not download$/, 60000) && (await t.buttons()).join() === 'Continue');
	await t.shots('summary-failed', 'The summary helper did not download');
	await t.click('btn-continue');
	await toChat(t, page, world, 'summary-failure');
});

await scenario('offline', { chatMiB: 2, summaryMiB: 2, pace: 100 }, async ({ world, t }) => {
	world.hf.set({ offline: true });
	await t.onTitle(new RegExp(`^${A}$`));
	await t.click('btn-start');
	t.check('offline: the plain reason, Try again and the file picker', await t.onTitle(/^No internet connection$/, 40000) && /Margin can't reach the internet to download the model\./.test(await t.text()) && (await t.buttons()).join() === 'Try again,Use a model file I already have');
	await t.shots('offline', 'No internet connection');
	world.hf.set({ offline: false });
	await t.click('btn-start');
	t.check('back online: Try again downloads', await t.onTitle(STEP1, 40000));
	await t.shots('retry-downloading', null);
	t.check('and it carries on to step 2', await t.onTitle(STEP2, 60000));
});

await scenario('line-cut', { chatMiB: 4, summaryMiB: 2, pace: 20 }, async ({ world, t }) => {
	world.hf.set({ dropAt: 1 << 20 });
	await t.onTitle(new RegExp(`^${A}$`));
	await t.click('btn-start');
	t.check('a line cut: "The download stopped at 1 MB. Nothing is lost." and Resume', await t.onTitle(/^The download stopped$/, 40000) && /The download stopped at \d+ MB\. Nothing is lost\./.test(await t.text()) && (await t.buttons()).join() === 'Resume');
	await t.shots('line-cut', 'The download stopped');
	await t.click('btn-resume');
	t.check('Resume carries on from the saved part', await t.onTitle(/^Step [12] of 2: Downloading/, 40000) && world.hf.hits.some((h) => h.range));
});

await scenario('checksum', { chatMiB: 2, summaryMiB: 2, pace: 20 }, async ({ world, t }) => {
	world.hf.set({ wrong: ['chat.gguf'] });
	await t.onTitle(new RegExp(`^${A}$`));
	await t.click('btn-start');
	t.check('a bad checksum: the plain sentence and "Download again"', await t.onTitle(/^The download did not match$/, 40000) && /did not match, so it was thrown away\./.test(await t.text()) && (await t.buttons()).join() === 'Download again');
	await t.shots('checksum', 'The download did not match');
	world.hf.set({ wrong: [] });
	await t.click('btn-start');
	t.check('Download again fetches the right file', await t.onTitle(/^(Step [12] of 2: Downloading|Starting the model)/, 40000));
});

// ---- low disk: the data folder lives on a small real disk image, so the store itself finds too little room ----------------------------------------------
if (!only || only === 'low-disk') {
	const img = fs.mkdtempSync(path.join(os.tmpdir(), 'firstrun-disk-'));
	const vol = path.join(img, 'vol');
	const file = path.join(img, 'd.sparseimage');
	let attached = false;

	try {
		fs.mkdirSync(vol);
		execFileSync('/usr/bin/hdiutil', ['create', '-size', '2300m', '-fs', 'APFS', '-volname', 'mfr', '-type', 'SPARSE', file], { stdio: 'ignore' });
		execFileSync('/usr/bin/hdiutil', ['attach', file, '-mountpoint', vol, '-nobrowse'], { stdio: 'ignore' });
		attached = true;
		const free = Number(execFileSync('python3', ['-c', `import shutil;print(shutil.disk_usage('${vol}').free)`]).toString());
		const ballast = path.join(vol, 'ballast');

		execFileSync('/bin/dd', ['if=/dev/zero', `of=${ballast}`, 'bs=1048576', `count=${Math.ceil((free - 1.9e9) / 1048576)}`], { stdio: 'ignore' });
		await scenario('low-disk', { chatMiB: 2, summaryMiB: 2, pace: 40, dataDir: path.join(vol, 'data') }, async ({ t, page }) => {
			await t.onTitle(new RegExp(`^${A}$`));
			await t.click('btn-start');
			t.check('low disk: "Download paused", the plain sentence, Resume and Cancel', await t.onTitle(/^Download paused$/, 40000) && /Your Mac ran low on space\. Free up 2 GB, then resume\./.test(await t.text()) && (await t.buttons()).join() === 'Resume,Cancel');
			t.check('low disk is paused, not failed: a neutral dot labelled "Download paused", never the red failed dot', await page.evaluate(() => { const d = document.getElementById('dot'); return !d.hidden && d.classList.contains('paused') && !d.classList.contains('failed') && d.getAttribute('aria-label') === 'Download paused'; }));
			await t.shots('low-disk', 'Download paused');
			await t.click('btn-resume');
			await sleep(2500);
			t.check('Resume with the space still short stays on the same screen (nothing is lost)', /ran low on space/.test(await t.text()));
			fs.rmSync(ballast); // the person frees the space
			await t.click('btn-resume');
			t.check('with the space back, Resume downloads', await t.onTitle(/^Step [12] of 2: Downloading/, 40000));
			await t.shots('low-disk-resumed', null);
		});
	} catch (error) {
		console.log('FAIL low-disk setup', error.message);
		results.push(false);
	} finally {
		if (attached) try { execFileSync('/usr/bin/hdiutil', ['detach', vol, '-force'], { stdio: 'ignore' }); } catch { /* already gone */ }
		fs.rmSync(img, { recursive: true, force: true });
	}
}

await scenario('quit-and-resume', { chatMiB: 8, summaryMiB: 2, pace: 150 }, async ({ world, t, relaunch }) => {
	await t.onTitle(new RegExp(`^${A}$`));
	await t.click('btn-start');
	t.check('downloading', await t.onTitle(STEP1));
	await sleep(4000);
	const before = (await world.status()).doneBytes;
	t.check('some of the file is on disk before quitting', before > 0);
	const page = await relaunch(); // quit the app (the store goes with it) and open it again
	const t2 = pageTools(page, results, SHOTS, 'quit-and-resume-after');
	t2.check('after the relaunch the app opens on the same step and carries on by itself', await t2.onTitle(STEP1, 40000));
	await t2.shots('after-relaunch', null);
	t2.check('it asked the server only for the rest (a Range request)', world.hf.hits.some((h) => h.range && !h.range.startsWith('bytes=0-')));
	t2.check('and it reaches step 2', await t2.onTitle(STEP2, 90000));
});

await scenario('model-did-not-start', { chatMiB: 2, summaryMiB: 2, pace: 5, readyTimeoutMs: 6000 }, async ({ world, page, t }) => {
	await t.onTitle(new RegExp(`^${A}$`));
	await t.click('btn-start');
	t.check('the model never answers: "The model did not start" with the memory sentence', await t.onTitle(/^The model did not start$/, 90000) && /Your Mac may be short on memory\./.test(await t.text()));
	t.check('three ways forward, Try again first', (await t.buttons()).join() === 'Try again,Choose a smaller model,Open the log');
	t.check('model failed: the red dot is read as "The model did not start", not "The download failed"', await page.evaluate(() => document.getElementById('dot').getAttribute('aria-label') === 'The model did not start'));
	await t.shots('model-failed', 'The model did not start');
	await t.click('btn-chooseSmaller');
	t.check('Choose a smaller model opens the list', await t.onTitle(/^Choose a model$/));
	await t.shots('choose-smaller', 'Choose a model');
	await page.evaluate(() => window.desktop.firstrun.go('back'));
	fs.writeFileSync(world.flag, 'ok');
	await t.until(async () => page.url().startsWith(MODEL_ON), 8000); // a model that finishes loading is noticed by itself
	if (!page.url().startsWith(MODEL_ON)) await t.click('btn-tryAgain');
	t.check('Try again, once the model can load, opens the chat', await t.until(async () => page.url().startsWith(MODEL_ON), 60000));
});

await scenario('foreign-program', { chatMiB: 2, summaryMiB: 2, pace: 5, readyTimeoutMs: 600000 }, async ({ world, page, t }) => {
	const other = spawn('python3', ['-c', `import http.server\nhttp.server.HTTPServer(('127.0.0.1',${UI}),http.server.BaseHTTPRequestHandler).serve_forever()`], { stdio: 'ignore' });

	try {
		await sleep(800); // it answers /health with an error: something that is not the chat model
		await t.onTitle(new RegExp(`^${A}$`));
		await t.click('btn-start');
		t.check('a foreign program on the model\'s place: the reason is drawn in plain words', await t.onTitle(/^The model did not start$/, 60000) && /Another program on this Mac is using what the model needs, so Margin left it alone\./.test(await t.text()));
		t.check('no port number, no process number, no memory advice', !/\b\d{4,5}\b|process|port|memory/i.test(await t.text()));
		await t.shots('foreign-program', 'The model did not start');
		other.kill('SIGKILL');
		await sleep(500);
		await t.click('btn-tryAgain');
		await toChat(t, page, world, 'foreign-program');
	} finally {
		other.kill('SIGKILL');
	}
});

const bad = results.filter((r) => !r).length;

console.log(`\n${results.length - bad}/${results.length} passed; screenshots in ${SHOTS}`);
process.exit(bad ? 1 : 0);
