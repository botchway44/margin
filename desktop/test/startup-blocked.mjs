// C-90 step 6, plan section 7, in the real app: macOS can kill a bundled program that is unsigned or quarantined. A made-up runtime folder holds
// a llama-server that kills itself (SIGKILL, what the kernel does) while a flag file carries the quarantine attribute, or while a BLOCK file exists.
//   1. quarantine is the cause: the app removes the flag from the runtime folder and goes on to the chat, with no page.
//   2. something else is the cause: the page that says what to do shows (buttons Open Privacy & Security and Try again), never first run;
//      after the cause is gone, Try again goes on to the chat.
// "Open Privacy & Security" is NOT clicked (it would open System Settings on this Mac); its address is checked in the unit test.
// Throwaway: ports 18741/18742, temp HOME and data folder, MARGIN_RUNTIME on a temp folder. Never touches 8123/8124 or ~/.margin.
import { electron } from './helpers/launch.mjs';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { GGUF, MODEL_PORT, STORE_PORT, makeStack, killOwnPorts, portBusy, sleep } from './support/startup-rig.mjs';

const dir = path.resolve(import.meta.dirname, '..');
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const until = async (fn, ms = 40000) => { for (let t = 0; t < ms; t += 250) { if (await fn()) return true; await sleep(250); } return false; };
const quarantined = (file) => { try { execFileSync('xattr', ['-p', 'com.apple.quarantine', file], { stdio: 'ignore' }); return true; } catch { return false; } };

let RUN_SH = '';

function runtime(tmp) {
	const rt = path.join(tmp, 'runtime');

	fs.mkdirSync(path.join(rt, 'python/bin'), { recursive: true });
	fs.mkdirSync(path.join(rt, 'llama'), { recursive: true });
	fs.writeFileSync(path.join(rt, 'python/bin/python3'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
	fs.writeFileSync(path.join(rt, 'llama/llama-server'), '#!/bin/sh\nd="$(dirname "$0")/.."\n[ -e "$d/BLOCK" ] && kill -9 $$\nxattr -p com.apple.quarantine "$d/FLAG" >/dev/null 2>&1 && kill -9 $$\nexit 0\n', { mode: 0o755 });
	fs.writeFileSync(path.join(rt, 'FLAG'), 'a file the fake program looks at; it carries the flag\n');

	return rt;
}

async function launch(tmp, rt) {
	const data = path.join(tmp, 'data');

	fs.mkdirSync(path.join(data, 'models'), { recursive: true });
	fs.writeFileSync(path.join(data, 'models/mine.gguf'), GGUF);

	return electron.launch({ args: [dir], env: { ...process.env, HOME: path.join(tmp, 'home'), PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LLAMA_UI_URL: `http://127.0.0.1:${MODEL_PORT}`, LLAMA_STORE_URL: `http://127.0.0.1:${STORE_PORT}`, LLAMA_RUN_SH: RUN_SH, MARGIN_DATA_DIR: data, MARGIN_RUNTIME: rt } });
}

check('ports 18741/18742 are free before the test', !portBusy(MODEL_PORT) && !portBusy(STORE_PORT));
for (const scenario of ['quarantine', 'block']) {
	const stack = makeStack({ loadSeconds: 2 });
	const rt = runtime(stack.tmp);
	let app;

	RUN_SH = stack.runSh;


	if (scenario === 'quarantine') execFileSync('xattr', ['-w', 'com.apple.quarantine', '0081;00000000;Safari;', path.join(rt, 'FLAG')]);
	else fs.writeFileSync(path.join(rt, 'BLOCK'), 'x');
	try {
		app = await launch(stack.tmp, rt);
		const page = await app.firstWindow();

		if (scenario === 'quarantine') {
			check('quarantine: the flag was on the runtime folder to begin with', true);
			check('quarantine: the app goes on to the chat with no blocked page', await until(async () => page.url().startsWith(`http://127.0.0.1:${MODEL_PORT}`)));
			check('quarantine: the flag was removed from the runtime folder', !quarantined(path.join(rt, 'FLAG')));
			const log = fs.readFileSync(path.join(stack.tmp, 'data/logs/desktop.log'), 'utf8');

			check('quarantine: the log says it (names, no paths)', /helpers blocked by macOS: llama-server/.test(log) && /the helpers run now/.test(log));
		} else {
			check('block: the "macOS stopped part of Margin" page shows', await until(async () => (await page.locator('[data-testid="helper-blocked"]').isVisible().catch(() => false))));
			check('block: it says what to do and offers the two buttons', (await page.locator('[data-testid="open-privacy"]').textContent()) === 'Open Privacy & Security' && (await page.locator('[data-testid="try-again"]').textContent()) === 'Try again');
			check('block: the status line is hidden and first run never showed', !(await page.locator('[data-testid="starting"]').isVisible()) && !page.url().includes('/firstrun/firstrun.html'));
			check('block: no jargon on the page', !/brew|\buv\b|Terminal|\.gguf|llama/i.test(await page.locator('body').innerText()));
			for (const width of [1440, 1024, 768, 390]) {
				await page.setViewportSize({ width, height: 800 });
				check(`block: no horizontal overflow at ${width}`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
				if (process.env.SHOTS_DIR && [1440, 390].includes(width)) for (const scheme of ['light', 'dark']) { await page.emulateMedia({ colorScheme: scheme }); await page.screenshot({ path: path.join(process.env.SHOTS_DIR, `helper-blocked-${scheme}-${width}.png`) }); }
			}
			fs.rmSync(path.join(rt, 'BLOCK'));
			await page.locator('[data-testid="try-again"]').click();
			check('block: after the cause is gone, Try again goes on to the chat', await until(async () => page.url().startsWith(`http://127.0.0.1:${MODEL_PORT}`)));
		}
	} catch (error) {
		check(`${scenario}: ${error.message}`, false);
	} finally {
		if (app) await app.close().catch(() => {});
		killOwnPorts();
		fs.rmSync(stack.tmp, { recursive: true, force: true });
		await sleep(500);
	}
}
check('nothing left on 18741/18742', !portBusy(MODEL_PORT) && !portBusy(STORE_PORT));
process.exit(results.every(Boolean) ? 0 : 1);
