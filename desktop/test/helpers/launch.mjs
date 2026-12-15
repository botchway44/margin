// The ONE way a desktop spec starts the real Electron app. It keeps the window off every display and non-activating
// (MARGIN_TEST_OFFSCREEN, see desktop/test-mode.js), so a run never pops a window up or takes the focus, and it refuses to
// start against live data (guard.mjs). Playwright drives these windows exactly as before: set a viewport with
// page.setViewportSize for 1440 / 1024 / 768 / 390.
//   import { electron } from './helpers/launch.mjs';   // same shape as playwright's `_electron`: electron.launch({ args, env })
// MARGIN_TEST_VISIBLE=1 turns the quiet mode off (only for the positive control of prove-quiet.mjs).
// A spec that needs a visible window must say so with { visible: true } AND be listed in VISIBLE_SPECS (the reason is
// next to it); the unit test checks that list.
import { _electron, chromium } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertThrowaway } from './guard.mjs';

const dir = path.resolve(import.meta.dirname, '../..');
const PROFILE_PREFIX = 'desktop-profile-';
const DATA_PREFIX = 'margin-data-';
const EXE = path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron');

/** Specs that need a window on a real display, and why. Empty when every spec can run off screen. */
export const VISIBLE_SPECS = {};

/** The environment that keeps an Electron process off screen. A spec that spawns the app binary itself spreads this in. */
export const QUIET_ENV = { MARGIN_TEST_OFFSCREEN: '1' };

/** The app's arguments for a throwaway run: a profile of its own, and the mock keychain (without it every spec shows macOS's "Keychain Not Found" dialog). */
export function launchArgs(args, profileDir = () => fs.mkdtempSync(path.join(os.tmpdir(), PROFILE_PREFIX))) {
	const withProfile = args.some((a) => a.startsWith('--user-data-dir=')) ? args : [...args, `--user-data-dir=${profileDir()}`];

	return withProfile.includes('--use-mock-keychain') ? withProfile : [...withProfile, '--use-mock-keychain'];
}

/**
 * Remove a temp folder this module made itself. It refuses anything that is not a direct child of the OS temp folder whose
 * name starts with the prefix this module gave it, so a path from outside (a spec's own profile, a real data folder) is never touched.
 */
export function removeOwnTempDir(folder, prefix) {
	const tmp = fs.realpathSync(os.tmpdir());
	let real;

	try {
		real = fs.realpathSync(folder);
	} catch {
		return; // already gone
	}

	if (path.dirname(real) !== tmp || !path.basename(real).startsWith(prefix)) return;
	fs.rmSync(real, { recursive: true, force: true });
}

export const electron = {
	/** Same options as playwright's electron.launch; fills in what a throwaway run needs. */
	async launch(options = {}) {
		const args = options.args ?? [dir];
		const made = []; // the temp folders this launch made itself: removed when the app closes (a spec's own folders are the spec's to remove)
		const withProfile = launchArgs(args, () => {
			const profile = fs.mkdtempSync(path.join(os.tmpdir(), PROFILE_PREFIX));

			made.push([profile, PROFILE_PREFIX]);

			return profile;
		});
		const env = { ...process.env, ...(options.env ?? {}), ...(options.visible || process.env.MARGIN_TEST_VISIBLE ? {} : QUIET_ENV) };

		if (!env.MARGIN_DATA_DIR) {
			env.MARGIN_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), DATA_PREFIX));
			made.push([env.MARGIN_DATA_DIR, DATA_PREFIX]);
		}

		const cleanUp = () => made.forEach(([folder, prefix]) => removeOwnTempDir(folder, prefix));

		try {
			assertThrowaway({ env, args: withProfile });
			const { visible, ...rest } = options;
			const app = await _electron.launch({ executablePath: EXE, ...rest, args: withProfile, env });

			app.on('close', cleanUp);

			return app;
		} catch (error) {
			cleanUp();
			throw error;
		}
	}
};

/** Newest headless Chromium that Playwright installed on this machine (a newer Playwright may have fetched another build). */
function installedChromium() {
	const shells = path.join(os.homedir(), 'Library/Caches/ms-playwright');

	if (!fs.existsSync(shells)) return undefined;

	return fs.readdirSync(shells).filter((d) => d.startsWith('chromium_headless_shell-')).sort().reverse().map((d) => path.join(shells, d, 'chrome-headless-shell-mac-arm64/chrome-headless-shell')).find((p) => fs.existsSync(p));
}

/**
 * The ONE way a spec starts plain headless Chromium (no Electron), for a spec that serves a built page itself from a throwaway mock store.
 * It never opens a window and has no profile of the person's: a fresh anonymous context per page. CHROMIUM_PATH overrides the browser.
 */
export async function launchChromium() {
	return chromium.launch({ executablePath: process.env.CHROMIUM_PATH || installedChromium() });
}
