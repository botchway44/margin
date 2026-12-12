// Helpers for the release smoke (C-313): after the app has run and quit, the signed bundle must be unchanged.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/** Every __pycache__ folder under `dir` (relative paths), [] if `dir` does not exist. */
export function pycacheDirs(dir) {
	const out = [];
	const walk = (d) => {
		for (const e of fs.readdirSync(d, { withFileTypes: true })) {
			const full = path.join(d, e.name);

			if (e.isDirectory()) { if (e.name === '__pycache__') out.push(path.relative(dir, full)); else walk(full); }
		}
	};

	if (fs.existsSync(dir)) walk(dir);

	return out;
}

/** True when `codesign --verify --deep --strict` accepts the app; `output` is its message when not. */
export function appVerifies(app) {
	const r = spawnSync('codesign', ['--verify', '--deep', '--strict', app], { encoding: 'utf8' });

	return { ok: r.status === 0, output: `${r.stderr || ''}${r.stdout || ''}`.trim() };
}
