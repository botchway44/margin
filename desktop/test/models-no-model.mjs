// C-333 S1 (docs/plans/change-model.md 3.7), real Electron: when no chat model works, Home, New chat and the chat box say ONE sentence with ONE button
// "Set up a model", and the button opens the same chooser as first run, which downloads a model and opens the chat.
//   1. no model file anywhere and the model server gone ("no-model", at once)   2. after the chooser: download, model starts, chat opens, no notice
//   3. a model the person stopped never shows the notice; a model that dies and the desktop watchdog gives up on does (B8)
//   0. "Back to Margin" on a chooser opened from the chat; a double open is one open
// REAL store (python, :18861), a fake model server that serves a COPY of the built page (:18862), a fake run.sh, a fake Hugging Face with tiny files. Throwaway
// HOME, data folder and profile; never 8123/8124, never ~/.margin, never a real model. Needs the page built (cd ui/apps/chat && npm run build).
import { electron } from './helpers/launch.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { STORE, UI, makeWorld, portsFree, sleep, wait } from './support/models-world.mjs';

const dir = path.resolve(import.meta.dirname, '..');
const shots = process.env.SHOTS_DIR || path.join(os.tmpdir(), 'models-no-model-shots');
const WIDTHS = [1440, 1024, 768, 390];
const results = [];
const check = (n, ok) => (results.push(Boolean(ok)), console.log(ok ? 'ok  ' : 'FAIL', n));
const state = async () => (await fetch(`${STORE}/api/models/state`)).json();

check('ports 18861/18862 are free before the test', portsFree());
fs.mkdirSync(shots, { recursive: true });
const world = await makeWorld({ modelFile: false });
let app;

try {
	await world.startStore();
	await world.startModel();
	const chatId = await world.seedChat();

	app = await electron.launch({ args: [dir], env: world.env({ LLAMA_READY_TIMEOUT_MS: '3000' }) });
	const page = await app.firstWindow();
	const q = (id) => page.getByTestId(id);
	const hash = async (h) => { await page.evaluate((x) => { location.hash = x; }, h); await sleep(400); };
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const noticeCount = () => page.locator('[data-testid="model-setup-notice"]').count();
	const formCount = () => page.locator('.conversation-chat-form').count();
	const size = async (w) => { await page.setViewportSize({ width: w, height: 900 }); await sleep(300); };

	check('the chat opens from the fake model server (the model answers)', await wait(async () => page.url().startsWith(UI), 90000));
	check('the store says ok while the model answers', (await state()).state === 'ok');
	await hash('#/');
	check('POSITIVE CONTROL: with a model that answers, New chat has its chat box and no notice', Boolean(await wait(async () => (await formCount()) === 1, 20000)) && (await noticeCount()) === 0);

	// ---- 0. "Back to Margin": a chooser opened from the chat has a way back, and a double click opens it once
	const keepersBefore = await app.evaluate(() => global.__desktop.keepers());
	const logText = () => fs.readFileSync(path.join(world.data, 'logs', 'desktop.log'), 'utf8');
	const opens = () => logText().split('\n').filter((l) => l.includes('chooser: opened (back-test)')).length;
	const both = await app.evaluate(() => Promise.all([global.__desktop.chooseModel('back-test', { canLeave: true }), global.__desktop.chooseModel('back-test', { canLeave: true })]).then(() => 'both settled', (e) => `rejected: ${e}`));
	check(`a second open while the first loads is the same open (no rejection: ${both}; opened ${opens()} time)`, both === 'both settled' && opens() === 1);
	check('the chooser opened from the chat shows "Back to Margin"', Boolean(await wait(async () => page.url().endsWith('/firstrun/firstrun.html') && (await q('firstrun-leave').isVisible().catch(() => false)), 30000)));
	for (const width of WIDTHS) {
		await size(width);
		const leave = await q('firstrun-leave').boundingBox();
		check(`Back to Margin@${width}: no overflow, in view${width <= 768 ? ', 44px tall (' + Math.round(leave.height) + ')' : ''}`, (await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)) && leave.x >= 0 && leave.x + leave.width <= width && (width > 768 || leave.height >= 43.5));
	}
	await size(1440);
	await q('firstrun-leave').focus();
	await page.keyboard.press('Enter'); // a keyboard works it too
	check('Back to Margin shows the chat again (the page served by the model)', Boolean(await wait(async () => page.url().startsWith(UI), 30000)));
	check('the model keeper is as it was before the chooser opened', JSON.stringify(await app.evaluate(() => global.__desktop.keepers())) === JSON.stringify(keepersBefore));
	check('nothing changed on disk: server.env still names no model', !fs.existsSync(path.join(world.data, 'server.env')) || !/MODEL_FILE/.test(fs.readFileSync(path.join(world.data, 'server.env'), 'utf8')));
	await hash('#/');
	check('after Back the chat box is there and there is no notice', Boolean(await wait(async () => (await formCount()) === 1, 20000)) && (await noticeCount()) === 0);

	// ---- 1. the model is gone and there is no model file anywhere: the store says "no-model"
	world.blockModel(true); // the real run.sh cannot start a model that does not exist either
	world.killModel();
	check('the store says "no-model" (no model file, nothing answers)', Boolean(await wait(async () => (await state()).state === 'no-model', 30000)));
	for (const width of WIDTHS) {
		await size(width);
		await hash('#/home');
		check(`Home@${width}: the notice shows its one sentence and one button`, Boolean(await wait(async () => (await noticeCount()) === 1, 20000)) && (await q('model-setup-words').innerText()) === 'Margin has no model to chat with yet.' && (await page.locator('[data-testid="model-setup-notice"] button').count()) === 1);
		check(`Home@${width}: no horizontal overflow`, await noOverflow());
		const box = await q('model-setup-button').boundingBox();
		if (width <= 768) check(`Home@${width}: the button is a 44px touch target (${Math.round(box.height)}px)`, box.height >= 43.5);
		if (width === 1440 || width === 390) await page.screenshot({ path: path.join(shots, `no-model-home-${width}.png`) });
		await hash('#/');
		check(`New chat@${width}: the notice takes the chat box's place`, Boolean(await wait(async () => (await noticeCount()) === 1, 20000)) && (await formCount()) === 0);
		check(`New chat@${width}: no horizontal overflow`, await noOverflow());
		if (width === 1440 || width === 390) await page.screenshot({ path: path.join(shots, `no-model-newchat-${width}.png`) });
		await hash(`#/chat/${chatId}`);
		check(`a chat@${width}: the chat box is replaced too, the messages stay`, Boolean(await wait(async () => (await noticeCount()) === 1, 20000)) && (await formCount()) === 0 && (await page.getByText('Hi there.').count()) >= 1);
		check(`a chat@${width}: no horizontal overflow`, await noOverflow());
	}

	// ---- 2. "Set up a model" opens the chooser, which downloads, starts the model and opens the chat
	await size(1440);
	await hash('#/home');
	await q('model-setup-button').click();
	check('"Set up a model" opens the chooser (the first-run page, in this window)', Boolean(await wait(async () => page.url().endsWith('/firstrun/firstrun.html'), 20000)));
	const screen = () => page.evaluate(() => window.desktop.firstrun.state()).catch(() => null);
	check('the chooser starts from the suggestion (not "starting")', Boolean(await wait(async () => (await screen())?.screen === 'suggest', 30000)));
	for (const width of WIDTHS) {
		await size(width);
		check(`chooser@${width}: no horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
		const heights = await page.locator('[data-testid="firstrun-buttons"] button').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
		if (width <= 768) check(`chooser@${width}: every button is at least 44px tall`, heights.length === 2 && heights.every((h) => h >= 43.5));
		if (width === 1440 || width === 390) await page.screenshot({ path: path.join(shots, `no-model-chooser-${width}.png`) });
	}
	await size(1440);
	world.blockModel(false);
	await q('btn-start').click();
	check('the download runs and the chat opens again', Boolean(await wait(async () => page.url().startsWith(UI), 120000)));
	check('the model file is named in server.env and the app started the model once (ONLY=model)', /MODEL_FILE=chat\.gguf/.test(fs.readFileSync(path.join(world.data, 'server.env'), 'utf8')) && world.runShLog().filter((x) => x === 'ONLY=model').length >= 1);
	check('the store says ok again, and Home has no notice', Boolean(await wait(async () => (await state()).state === 'ok', 30000)));
	await hash('#/home');
	await sleep(6000); // two polls of the store
	check('Home: no notice while the model answers', (await noticeCount()) === 0);

	// ---- 3a. the person STOPS the model on purpose (Systems > Chat model > Stop): minutes later still no notice and the chat box stays (the store's own countdown says "gave up" after about 70 s)
	await app.evaluate(() => global.__desktop.services.run('stop', { name: 'model', quiet: true })).catch(() => {}); // quiet: the chat page stays up (the menu's own stop would show the loading screen); the fake model is not a real llama-server, so the stop itself may be refused, the person's wish is what counts
	world.blockModel(true);
	world.killModel();
	await hash('#/');
	check('the store, counting on its own, says down and gaveUp (about 70 s): that alone must not show the notice', Boolean(await wait(async () => { const s = await state(); return s.state === 'down' && s.gaveUp === true; }, 150000)));
	await sleep(25000); // well past the page's polls
	check(`stopped on purpose: no notice and the chat box is still there (notice ${await noticeCount()}, form ${await formCount()}, url ${page.url().slice(0, 40)}, ${JSON.stringify(await app.evaluate(() => global.__desktop.keepers()))})`, (await noticeCount()) === 0 && (await formCount()) === 1);
	check('the desktop says its watchdog has NOT given up on a model the person stopped', (await page.evaluate(() => window.desktop.models.gaveUp())).gaveUp === false);

	// ---- 3b. B8: the person starts it again, it dies, Margin restarts it three times and gives up: "down", then the notice
	await app.evaluate(() => global.__desktop.services.run('start', { name: 'model', quiet: true })).catch(() => {});
	check('while the watchdog is still trying: no notice yet', (await noticeCount()) === 0);
	check(`the desktop watchdog gives up on a model the person wants running (${JSON.stringify(await app.evaluate(() => global.__desktop.keepers()))})`, Boolean(await wait(async () => (await page.evaluate(() => window.desktop.models.gaveUp())).gaveUp === true, 150000)));
	check('Home shows the notice "The chat model will not start."', Boolean(await wait(async () => (await noticeCount()) === 1, 60000)) && (await q('model-setup-words').innerText()) === 'The chat model will not start.');
	await hash('#/');
	check('New chat: the chat box is replaced', Boolean(await wait(async () => (await noticeCount()) === 1, 20000)) && (await formCount()) === 0);
	for (const width of [1440, 390]) {
		await size(width);
		check(`down@${width}: no horizontal overflow`, await noOverflow());
		if (width === 390) await page.screenshot({ path: path.join(shots, 'no-model-down-390.png') });
	}
	await size(1440);
	await hash('#/home');
	await q('model-setup-button').click();
	check('B8: the button opens the chooser, which starts from the suggestion again (the old "done" is forgotten)', Boolean(await wait(async () => page.url().endsWith('/firstrun/firstrun.html') && (await screen())?.screen === 'suggest', 30000)));
	check('...and the model file already downloaded is still on disk', fs.existsSync(path.join(world.data, 'models', 'chat.gguf')));
} catch (error) {
	check(`no exception: ${error.message}`, false);
} finally {
	await app?.close().catch(() => {});
	world.close();
}
const failed = results.filter((x) => !x).length;

console.log(`${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
