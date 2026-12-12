// The environment release-smoke.mjs gives the packaged app: throwaway HOME and data folder, its OWN ports (never 8123/8124, which a running
// Margin uses), and a plain PATH. With --skip-runtime (a build with no bundled programs) the store needs uv and python3, so the folders where
// this Mac keeps them are added.
import { spawnSync } from 'node:child_process';
import path from 'node:path';

export const MODEL_PORT = 18741;
export const STORE_PORT = 18742;

/** Where a program lives on this Mac (a login shell's PATH), or null. */
export function whichOnThisMac(name) {
	const r = spawnSync('/bin/sh', ['-c', `command -v ${name}`], { env: process.env });
	const found = r.status === 0 ? r.stdout.toString().trim() : '';

	return found.startsWith('/') ? found : null;
}

export function smokeEnv({ home, data, skipRuntime, which = whichOnThisMac }) {
	const dirs = ['/usr/bin', '/bin'];

	if (skipRuntime) for (const name of ['uv', 'python3']) { const found = which(name); const dir = found && path.dirname(found); if (dir && !dirs.includes(dir)) dirs.push(dir); }

	return {
		PATH: dirs.join(':'), HOME: home, MARGIN_DATA_DIR: data,
		PORT: String(MODEL_PORT), STORE_PORT: String(STORE_PORT),
		LLAMA_UI_URL: `http://127.0.0.1:${MODEL_PORT}`, LLAMA_STORE_URL: `http://127.0.0.1:${STORE_PORT}`,
		MARGIN_TEST: '1', MARGIN_IN_APPLICATIONS: '1',
		MARGIN_PROBE: JSON.stringify({ ramBytes: 24 * 1024 ** 3, freeDiskBytes: 212 * 1024 ** 3, arch: 'arm64', chip: 'Apple M2' })
	};
}
