// The rule that no test touches the owner's live Margin: never the live ports (8123 model + UI, 8124 chat store),
// never ~/.margin or ~/.llama-ui-lab, never the app's own profile folders. Pure functions, so it is unit-tested
// (test/launch-guard.test.js) and the launcher can call it before it starts anything.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const LIVE_PORTS = [8123, 8124];

const real = (p) => {
	try { return fs.realpathSync(p); } catch { return path.resolve(p); }
};
const inside = (child, parent) => {
	const c = real(child);
	const p = real(parent);
	return c === p || c.startsWith(p + path.sep);
};

/** Folders a test must never use as its data or profile folder (the live ones). */
export function liveFolders(home = os.homedir()) {
	return [
		path.join(home, '.margin'),
		path.join(home, '.llama-ui-lab'),
		path.join(home, 'Library', 'Application Support', 'Margin'),
		path.join(home, 'Library', 'Application Support', 'llama-chat-desktop'),
		path.join(home, 'Library', 'Application Support', 'Llama Chat'),
		path.join(home, 'Library', 'Application Support', 'llama-ui-lab')
	];
}

const portOf = (url) => {
	try {
		const u = new URL(url);

		return Number(u.port || (u.protocol === 'https:' ? 443 : 80));
	} catch {
		return null;
	}
};

/** Returns the list of reasons this launch would touch the live app (empty when it is safe). */
export function problems({ env, args = [], home = os.homedir() }) {
	const out = [];

	for (const key of ['LLAMA_UI_URL', 'LLAMA_STORE_URL']) {
		const url = env[key];

		if (!url) out.push(`${key} is not set: the app would use its default, the live ${key === 'LLAMA_UI_URL' ? 'chat page on :8123' : 'chat store on :8124'} (start a throwaway stack with helpers/stack.mjs)`);
		else if (LIVE_PORTS.includes(portOf(url))) out.push(`${key}=${url} is a live port (${LIVE_PORTS.join(' and ')})`);
	}
	const data = env.MARGIN_DATA_DIR;

	if (!data) out.push('MARGIN_DATA_DIR is not set: the app would use the real data folder (~/.margin)');
	else if (liveFolders(home).some((f) => inside(data, f))) out.push(`MARGIN_DATA_DIR=${data} is the live data folder`);
	const profile = args.find((a) => a.startsWith('--user-data-dir='))?.slice('--user-data-dir='.length);

	if (!profile) out.push('no --user-data-dir: the app would use its real profile');
	else if (liveFolders(home).some((f) => inside(profile, f))) out.push(`--user-data-dir=${profile} is the live profile`);

	return out;
}

export function assertThrowaway(launch) {
	const found = problems(launch);

	if (found.length) throw new Error(`refusing to launch the app against live data:\n  - ${found.join('\n  - ')}`);
}
