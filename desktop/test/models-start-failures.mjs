// C-333 S1 (docs/plans/change-model.md B4 and B6), real Electron: no failure screen ends with only "Try again".
//   B4a  the model server stopped (run.sh exits)     -> "The model server stopped": Try again AND Choose another model
//   B4b  the model never answered (waited out)       -> "The model did not start":  Try again AND Choose another model; and the "keeps stopping" status link
//   B6   first run says "done" but the model file is gone (no .gguf anywhere) -> "The model file is gone": Download again AND Choose another model
// Each "Choose another model" opens the chooser (the first-run page) at the suggestion, and the download then opens the chat.
// REAL store (python, :18861), a fake model server serving a COPY of the built page (:18862), fake run.sh, fake Hugging Face with tiny files; throwaway HOME, data and profile.
import { electron } from './helpers/launch.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { UI, makeWorld, portsFree, sleep, wait } from './support/models-world.mjs';

const dir = path.resolve(import.meta.dirname, '..');
const shots = process.env.SHOTS_DIR || path.join(os.tmpdir(), 'models-start-failures-shots');
const WIDTHS = [1440, 1024, 768, 390];
const results = [];
const check = (n, ok, why) => (results.push(Boolean(ok)), console.log(ok ? 'ok  ' : 'FAIL', n), !ok && why && why().then((x) => console.log('     ->', x)).catch(() => {}));

fs.mkdirSync(shots, { recursive: true });
check('ports 18861/18862 are free before the test', portsFree());

/** At every width: no horizontal overflow, and on touch widths every button or link in `scope` is at least 44px tall. */
async function widths(page, name, scope, least = 2) {
	for (const width of WIDTHS) {
		await page.setViewportSize({ width, height: 900 });
		await sleep(300);
		check(`${name}@${width}: no horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
		const heights = await page.locator(scope).evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().width > 0).map((e) => e.getBoundingClientRect().height));

		if (width <= 768) check(`${name}@${width}: every button is at least 44px tall (${heights.map(Math.round).join(', ')})`, heights.length >= least && heights.every((h) => h >= 43.5));
		if (width === 1440 || width === 390) await page.screenshot({ path: path.join(shots, `${name.replace(/\W+/g, '-')}-${width}.png`) });
	}
	await page.setViewportSize({ width: 1440, height: 900 });
}

/** The chooser opens at the suggestion; the download then opens the chat. */
async function chooserToChat(world, page, name) {
	const screen = () => page.evaluate(() => window.desktop.firstrun.state()).catch(() => null);

	check(`${name}: "Choose another model" opens the chooser (the first-run page)`, Boolean(await wait(async () => page.url().endsWith('/firstrun/firstrun.html'), 30000)));
	check(`${name}: the chooser starts from the suggestion`, Boolean(await wait(async () => (await screen())?.screen === 'suggest', 30000)), async () => JSON.stringify(await screen()).slice(0, 400));
	await widths(page, `${name} chooser`, '[data-testid="firstrun-buttons"] button');
	world.blockModel(false);
	await page.getByTestId('btn-start').click();
	check(`${name}: the download runs and the chat opens`, Boolean(await wait(async () => page.url().startsWith(UI), 120000)));
	check(`${name}: the model file is named in server.env`, /MODEL_FILE=chat\.gguf/.test(fs.readFileSync(path.join(world.data, 'server.env'), 'utf8')));
}

async function scenario(name, { runSh, modelFile, timeoutMs, before }, body) {
	if (process.env.ONLY_SCENARIO && process.env.ONLY_SCENARIO !== name) return;
	const world = await makeWorld({ modelFile, runSh });
	let app;

	try {
		world.blockModel(true); // no model works here until the person chooses one
		if (before) before(world);
		app = await electron.launch({ args: [dir], env: world.env({ LLAMA_READY_TIMEOUT_MS: String(timeoutMs) }) });
		await body(world, app, await app.firstWindow());
	} catch (error) {
		check(`${name}: no exception: ${error.message}`, false);
	} finally {
		await app?.close().catch(() => {});
		if (process.env.KEEP_WORLD) { console.log('kept', world.tmp); for (const f of ['data/logs/desktop.log', 'run-sh.log']) console.log(`--- ${f}\n${fs.existsSync(path.join(world.tmp, f)) ? fs.readFileSync(path.join(world.tmp, f), 'utf8').split('\n').slice(-25).join('\n') : '(none)'}`); }
		world.close();
		await sleep(1500);
	}
}

// B4a: a model file exists, but run.sh ends with code 3 (the model cannot load)
await scenario('B4a', { runSh: 'exit', modelFile: true, timeoutMs: 600000 }, async (world, app, page) => {
	const title = () => page.locator('[data-testid="failed-title"]').textContent({ timeout: 500 }).catch(() => '');

	check('B4a: "The model server stopped" is shown', Boolean(await wait(async () => (await title()) === 'The model server stopped', 60000)));
	check('B4a: it has Try again AND Choose another model, and nothing else', (await page.locator('[data-testid="start-failed"] .btn').count()) === 2 && (await page.getByTestId('failed-try-again').isVisible()) && (await page.getByTestId('failed-choose-model').isVisible()));
	await widths(page, 'B4a failure', '[data-testid="start-failed"] .btn');
	await sleep(3000);
	check('B4a: it stays (it is not replaced by "Starting the model")', (await title()) === 'The model server stopped');
	await page.getByTestId('failed-choose-model').click();
	await chooserToChat(world, page, 'B4a');
});

// B4b: nothing exited, nothing answers: the wait runs out. The status line has the same way out once Margin has given up restarting.
await scenario('B4b', { runSh: 'hang', modelFile: true, timeoutMs: 600000 }, async (world, app, page) => {
	const link = page.getByTestId('status-choose-model');

	check('B4b: while the model is awaited, the starting page shows the status and no way out yet', Boolean(await wait(async () => page.locator('[data-testid="starting"]').isVisible().catch(() => false), 30000)) && !(await link.isVisible()));
	await app.evaluate(async () => global.__desktop.showChooseLink());
	check('B4b: once Margin has stopped restarting the model ("keeps stopping"), Choose another model appears under the status', Boolean(await wait(async () => link.isVisible().catch(() => false), 10000)));
	await widths(page, 'B4b status', '[data-testid="status-choose-model"]', 1);
	await link.click();
	await chooserToChat(world, page, 'B4b');
});
await scenario('B4c', { runSh: 'hang', modelFile: true, timeoutMs: 4000 }, async (world, app, page) => {
	const title = () => page.locator('[data-testid="failed-title"]').textContent({ timeout: 500 }).catch(() => '');

	check('B4c: the wait runs out: "The model did not start"', Boolean(await wait(async () => (await title()) === 'The model did not start', 60000)));
	check('B4c: it has Try again AND Choose another model', (await page.getByTestId('failed-try-again').isVisible()) && (await page.getByTestId('failed-choose-model').isVisible()));
	await widths(page, 'B4c failure', '[data-testid="start-failed"] .btn');
	await page.getByTestId('failed-choose-model').click();
	await chooserToChat(world, page, 'B4c');
});

// B6: firstrun.json says the chat model is done, its file was deleted by hand and no .gguf is anywhere
await scenario('B6', { runSh: 'exit', modelFile: false, timeoutMs: 600000, before: (world) => {
	fs.writeFileSync(path.join(world.data, 'firstrun.json'), JSON.stringify({ state: 'done', chat: { id: 'medium', file: 'chat.gguf', source: 'download', state: 'done', verified: ['chat.gguf'] }, summary: null }));
	fs.writeFileSync(path.join(world.data, 'server.env'), 'MODEL_FILE=chat.gguf\n');
} }, async (world, app, page) => {
	await world.startStore(); // the app starts the store itself in first run; started here so the file check is on the real store
	const screen = () => page.evaluate(() => window.desktop.firstrun.state()).catch(() => null);

	check('B6: first run opens (no model file)', Boolean(await wait(async () => page.url().endsWith('/firstrun/firstrun.html'), 60000)));
	check('B6: it says the model file is gone, with Download again AND Choose another model', Boolean(await wait(async () => (await screen())?.screen === 'failed' && (await screen())?.data.kind === 'gone', 30000)) && Boolean(await wait(async () => (await page.getByTestId('firstrun-title').innerText()) === 'The model file is gone', 10000)), async () => `${JSON.stringify(await screen()).slice(0, 300)} title=${await page.getByTestId('firstrun-title').innerText()}`);
	check('B6: it is not "starting" and no model was started for a file that is not there', world.runShLog().filter((x) => x === 'ONLY=model').length === 0);
	check('B6: the buttons are Download again and Choose another model', (await page.locator('[data-testid="firstrun-buttons"] button').allInnerTexts()).join('|') === 'Download again|Choose another model', async () => (await page.locator('[data-testid="firstrun-buttons"] button').allInnerTexts()).join('|'));
	await widths(page, 'B6 gone', '[data-testid="firstrun-buttons"] button');
	await page.getByTestId('btn-chooseAnother').click();
	check('B6: Choose another model opens the list, one row per model plus the file picker, and Back', Boolean(await wait(async () => (await screen())?.screen === 'choose', 20000)) && (await page.getByTestId('btn-back').count()) === 1);
	await widths(page, 'B6 list', '[data-testid="firstrun-rows"] button');
	await page.getByTestId('row-small').click();
	check('B6: picking a model goes to its suggestion', Boolean(await wait(async () => (await screen())?.screen === 'suggest' && (await screen())?.data.chatId === 'small', 20000)));
	world.blockModel(false);
	await page.getByTestId('btn-start').click();
	check('B6: the download runs and the chat opens', Boolean(await wait(async () => page.url().startsWith(UI), 120000)));
});

const failed = results.filter((x) => !x).length;

console.log(`${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
