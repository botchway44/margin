'use strict';
// Where Margin keeps everything. The same rule as store/src/chatstore/datadir.py (which also does the one-time move
// of ~/.llama-ui-lab to ~/.margin, only while no store runs): ~/.margin; or ~/.llama-ui-lab while that is the only
// folder (not moved yet); a fresh home gets ~/.margin; MARGIN_DATA_DIR (a full path) overrides all of that for a
// throwaway instance. This file never moves anything.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const NAME = '.margin';
const LEGACY_NAME = '.llama-ui-lab';

/** The folder in use right now. `env.HOME` (when given) overrides the real home, for tests with a throwaway HOME. */
function dataDir(home, env = process.env) {
	if (!home && env.MARGIN_DATA_DIR) return env.MARGIN_DATA_DIR;

	const base = home || env.HOME || os.homedir();
	const next = path.join(base, NAME);
	const legacy = path.join(base, LEGACY_NAME);

	if (fs.existsSync(next)) return next;

	try {
		if (fs.statSync(legacy).isDirectory()) return legacy;
	} catch {
		// no old folder
	}

	return next;
}

module.exports = { dataDir, NAME, LEGACY_NAME };
