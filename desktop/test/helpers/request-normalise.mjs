// Normalises a recorded model request so two runs of the same chat compare equal (desktop/test/request-golden.mjs). It changes ONLY what must vary
// between runs and nothing else, and says what it changed:
//   - the throwaway data folder, the stack's temp folder, any temp folder the spec made, and the home folder  -> <DATA>, <STACK>, <TMP>, <HOME>
//     (whole paths only: /tmp/s never matches inside /tmp/sibling)
//   - the ports of the stack's page and store (127.0.0.1:NNNNN or localhost:NNNNN, whole ports)               -> <UI>, <STORE>
//   - ids (uuids: chat ids; each distinct one gets <ID-n> by first appearance)                                 -> <ID-n>
//   - the store's workspace folder name of a chat (workspaces/c-<8 hex>: made by the store, new each run)     -> workspaces/<WS-n>, by first appearance
//   - the random fence token of a pins block and a pin note (utils/pins-block.ts, 24 hex characters): the
//     opening and closing marker of one block share a token, two blocks do not                                 -> pins-TOKEN-n, by first appearance
//   - the "updated" time of a chat in a search_chats result (the app stamps it with the time of the send)    -> updated <NOW>
// Numbering by first appearance keeps a difference visible: a request that points at another workspace, or closes a block with another token, changes
// the numbers and the golden fails. `leftovers(text)` then looks for anything that still looks like a run's own value (a uuid, a port, a time, a temp
// folder, the real home folder); the spec fails on a leftover instead of recording it, so a new source of variation is found, never hidden inside a golden.
import fs from 'node:fs';
import os from 'node:os';

const FENCE = /\b(pins|pin-update)-([0-9a-f]{24})\b/g;
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const WORKSPACE = /workspaces\/c-([0-9a-f]{8})\b/g;
const UPDATED = /\bupdated \d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:\+00:00|Z)/g;
const ISO = /\b\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:\+00:00|Z)/g;
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// a folder is matched as a whole path: not inside a longer name before it, and not the start of a longer name after it
const folderRe = (folder) => new RegExp(`(?<![\\w.~-])${escape(folder)}(?!\\.?[\\w-])`, 'g');
// a port is matched whole: 127.0.0.1:50111 is not the start of 127.0.0.1:501112
const hostRe = (host) => new RegExp(`(?<![\\w.])${escape(host)}(?!\\d)`, 'g');

const both = (folder) => {
	if (!folder) return [];

	let real = folder;

	try {
		real = fs.realpathSync(folder);
	} catch {
		// a folder that is gone is matched by its own spelling only
	}

	return [...new Set([folder, real])];
};

/** `places`: { data, stack, tmp: [folders the spec made], ui, store } as the spec knows them. */
export function normaliser(places) {
	const folders = [
		...both(places.data).map((p) => [folderRe(p), '<DATA>', p.length]),
		...both(places.stack).map((p) => [folderRe(p), '<STACK>', p.length]),
		...(places.tmp ?? []).flatMap(both).map((p) => [folderRe(p), '<TMP>', p.length]),
		...both(os.homedir()).map((p) => [folderRe(p), '<HOME>', p.length])
	].sort((a, b) => b[2] - a[2]); // the longest folder first: <DATA> sits inside <STACK>
	const hosts = [];

	for (const [url, label] of [[places.ui, '<UI>'], [places.store, '<STORE>']]) {
		const { port } = new URL(url);

		hosts.push([hostRe(`127.0.0.1:${port}`), label], [hostRe(`localhost:${port}`), label]);
	}

	const ids = new Map();
	const workspaces = new Map();
	const tokens = new Map();
	const numbered = (map, key, label) => {
		if (!map.has(key)) map.set(key, `${label}-${map.size + 1}`);

		return map.get(key);
	};

	const text = (s) => {
		let out = s;

		for (const [re, to] of folders) out = out.replace(re, to);

		for (const [re, to] of hosts) out = out.replace(re, to);

		out = out.replace(UUID, (id) => `<${numbered(ids, id.toLowerCase(), 'ID')}>`);
		out = out.replace(FENCE, (_, kind, token) => `${kind}-${numbered(tokens, token, 'TOKEN')}`);

		return out.replace(WORKSPACE, (_, id) => `workspaces/<${numbered(workspaces, id, 'WS')}>`).replace(UPDATED, 'updated <NOW>');
	};
	const walk = (v) => {
		if (typeof v === 'string') return text(v);

		if (Array.isArray(v)) return v.map(walk);

		if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [text(k), walk(x)]));

		return v;
	};

	return { ids: () => [...ids.keys()], value: walk };
}

/** What still looks like a value of this run after normalising: empty means nothing slipped through. */
export function leftovers(json) {
	const found = [];
	const find = (name, re) => {
		for (const m of json.matchAll(re)) found.push(`${name}: ${m[0]}`);
	};

	find('uuid', UUID);
	find('workspace id', /\bc-[0-9a-f]{8}\b/g);
	find('local port', /(?:127\.0\.0\.1|localhost):\d{4,5}/g);
	find('13-digit time', /\b1[5-9]\d{11}\b/g);
	find('10-digit time', /\b1[5-9]\d{8}\b(?!\d)/g);
	find('random fence', /\b(?:pins|pin-update)-(?!TOKEN-\d)[0-9a-f]{24}\b/g);
	find('temp folder of a run', /\b(?:desktop-profile|margin-stack|margin-data|margin-page|rg-[a-z]+)-[A-Za-z0-9]{4,}/g);
	// a time within a week of now is this run's own (the seeded chats carry fixed times in the past)
	for (const m of json.matchAll(ISO)) if (Math.abs(Date.now() - Date.parse(m[0])) < 7 * 86_400_000) found.push(`time near now: ${m[0]}`);

	for (const tmp of both(os.tmpdir())) if (json.includes(tmp)) found.push(`temp folder: ${tmp}`);

	if (json.includes(os.homedir())) found.push(`home folder: ${os.homedir()}`);

	return found;
}
