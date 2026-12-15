// The one setting of the agent cursor: "Show the agent's pointer" (Settings > Tools). On unless the person turned it off. It is kept in the app's data folder
// (browser-cursor.json), so it survives a restart; with no folder (a test's throwaway controller) it lives in memory.
const fs = require('node:fs');
const path = require('node:path');

function createCursorPref(dataDir) {
	const file = dataDir ? path.join(dataDir, 'browser-cursor.json') : null;
	let on = true;

	try {
		if (file) on = JSON.parse(fs.readFileSync(file, 'utf8')).show !== false;
	} catch {
		on = true; // no file yet, or one that cannot be read: the default
	}

	return {
		get: () => on,
		set(value) {
			on = value === true;
			if (!file) return on;
			try {
				fs.mkdirSync(path.dirname(file), { recursive: true });
				fs.writeFileSync(file, JSON.stringify({ show: on }), { mode: 0o600 });
			} catch {
				/* the setting still holds for this run */
			}

			return on;
		}
	};
}

module.exports = { createCursorPref };
