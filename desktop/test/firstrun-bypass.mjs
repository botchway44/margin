// C-333 S1, the "bypass" rows of docs/plans/change-model.md section 2 that exist today, in the real Electron app (never a real model, never 8123/8124):
//   B1   a .gguf already under ~/.lmstudio/models: first run never shows and the app opens with that model (so a person there has no chooser until it fails: B4)
//   --   closing the window during first run quits the app, and opening it again lands in first run again (nothing half-done is kept)
//   --   a second launch while first run is open focuses the first window and does not start a second first run
//   --   Escape on first run does nothing (first run has no Skip)
// REAL store (python, :18861), a fake model server serving a COPY of the built page (:18862), fake run.sh, throwaway HOME, data and profile.
import { electron } from './helpers/launch.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GGUF, UI, makeWorld, portsFree, sleep, wait } from './support/models-world.mjs';

const dir = path.resolve(import.meta.dirname, '..');
const results = [];
const check = (n, ok) => (results.push(Boolean(ok)), console.log(ok ? 'ok  ' : 'FAIL', n));
const WIDTHS = [1440, 1024, 768, 390];

check('ports 18861/18862 are free before the test', portsFree());

// B1: a model somewhere the app searches, none in Margin's own folder
{
	const world = await makeWorld({ modelFile: false, runSh: 'serve' });
	let app;

	try {
		fs.mkdirSync(path.join(world.home, '.lmstudio/models/x'), { recursive: true });
		fs.writeFileSync(path.join(world.home, '.lmstudio/models/x/found.gguf'), GGUF);
		app = await electron.launch({ args: [dir], env: world.env() });
		const page = await app.firstWindow();

		check('B1: the app opens the chat (the model found under ~/.lmstudio is used), not first run', Boolean(await wait(async () => page.url().startsWith(UI), 90000)));
		check('B1: first run never showed', !page.url().endsWith('/firstrun/firstrun.html') && world.runShLog().includes('ONLY=model'));
		for (const width of WIDTHS) {
			await page.setViewportSize({ width, height: 900 });
			await sleep(300);
			check(`B1@${width}: the chat has no horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
		}
	} catch (error) {
		check(`B1: no exception: ${error.message}`, false);
	} finally {
		await app?.close().catch(() => {});
		world.close();
		await sleep(1500);
	}
}

// first run: close and reopen, a second launch, Escape
{
	const world = await makeWorld({ modelFile: false, runSh: 'serve' });
	const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'bypass-profile-'));
	const launch = () => electron.launch({ args: [dir, `--user-data-dir=${profile}`], env: world.env() });
	let app;
	let second;

	try {
		app = await launch();
		let page = await app.firstWindow();
		const screen = () => page.evaluate(() => window.desktop.firstrun.state()).catch(() => null);

		check('first run opens on the suggestion', Boolean(await wait(async () => page.url().endsWith('/firstrun/firstrun.html') && (await screen())?.screen === 'suggest', 60000)));
		await page.keyboard.press('Escape');
		await sleep(800);
		check('Escape does nothing: still the suggestion, no Skip anywhere', page.url().endsWith('/firstrun/firstrun.html') && (await screen())?.screen === 'suggest' && (await page.getByText(/skip/i).count()) === 0);
		try {
			second = await launch(); // the same profile: the single-instance lock hands over to the first window
			await second.close().catch(() => {});
		} catch { /* the second process quits at once: playwright cannot attach to it */ }
		await sleep(1500);
		check('a second launch does not start a second first run: still ONE window, on the suggestion', page.url().endsWith('/firstrun/firstrun.html') && (await screen())?.screen === 'suggest' && (await app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((x) => x.getType() === 'window').length)) === 1);
		for (const width of WIDTHS) {
			await page.setViewportSize({ width, height: 900 });
			await sleep(300);
			check(`first run@${width}: no horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
		}
		await app.close().catch(() => {}); // closing the window quits the app
		await sleep(1500);
		app = await launch();
		page = await app.firstWindow();
		check('after closing and opening again, first run starts again from the suggestion', Boolean(await wait(async () => page.url().endsWith('/firstrun/firstrun.html') && (await page.evaluate(() => window.desktop.firstrun.state()).catch(() => null))?.screen === 'suggest', 60000)));
		check('nothing was downloaded or started behind the person\'s back', !fs.existsSync(path.join(world.data, 'models', 'chat.gguf')) && !world.runShLog().includes('ONLY=model'));
	} catch (error) {
		check(`first run: no exception: ${error.message}`, false);
	} finally {
		await app?.close().catch(() => {});
		await second?.close().catch(() => {});
		world.close();
	}
}
const failed = results.filter((x) => !x).length;

console.log(`${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
