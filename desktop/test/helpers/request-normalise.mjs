// Normalises a recorded model request so two runs of the same chat compare equal (desktop/test/request-golden.mjs). It changes ONLY what must vary
// between runs and nothing else, and says what it changed:
//   - the throwaway data folder, the stack's temp folder, any temp folder the spec made, and the home folder  -> <DATA>, <STACK>, <TMP>, <HOME>
//   - the ports of the stack's page and store (127.0.0.1:NNNNN)                                                -> <UI>, <STORE>
//   - the store's workspace folder name of a chat (workspaces/c-<8 hex>: made by the store, new each run)     -> workspaces/<WS>
//   - the "updated" time of a chat in a search_chats result (the app stamps it with the time of the send)    -> updated <NOW>
//   - ids (uuids: chat ids; each distinct one gets <ID-n> by first appearance)                                 -> <ID-n>
//   - the random fence token of a pins block and a pin note (utils/pins-block.ts, 24 hex characters)          -> TOKEN
// `leftovers(text)` then looks for anything that still looks like a run's own value (a uuid, a port, a 13-digit time, the real home folder);
// the spec fails on a leftover instead of recording it, so a new source of variation is found, never hidden inside a golden.
import fs from 'node:fs';
import os from 'node:os';

const FENCE = /\b(pins|pin-update)-[0-9a-f]{24}\b/g;
const UPDATED = /\bupdated \d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:\+00:00|Z)/g;
const ISO = /\b\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:\+00:00|Z)/g;
const WORKSPACE = /workspaces\/c-[0-9a-f]{8}\b/g;
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g;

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
		...both(places.data).map((p) => [p, '<DATA>']),
		...both(places.stack).map((p) => [p, '<STACK>']),
		...(places.tmp ?? []).flatMap(both).map((p) => [p, '<TMP>']),
		...both(os.homedir()).map((p) => [p, '<HOME>'])
	].sort((a, b) => b[0].length - a[0].length); // the longest folder first: <DATA> sits inside <STACK>
	const ports = [[new URL(places.ui).host, '<UI>'], [new URL(places.store).host, '<STORE>']];
	const ids = new Map();

	const text = (s) => {
		let out = s;

		for (const [from, to] of folders) out = out.split(from).join(to);

		for (const [from, to] of ports) out = out.split(from).join(to);

		out = out.replace(UUID, (id) => {
			if (!ids.has(id)) ids.set(id, `<ID-${ids.size + 1}>`);

			return ids.get(id);
		});

		return out.replace(FENCE, '$1-TOKEN').replace(WORKSPACE, 'workspaces/<WS>').replace(UPDATED, 'updated <NOW>');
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
	find('workspace id', /workspaces\/c-[0-9a-f]{8}\b/g);
	find('local port', /127\.0\.0\.1:\d{4,5}/g);
	find('13-digit time', /\b1[5-9]\d{11}\b/g);
	find('10-digit time', /\b1[5-9]\d{8}\b(?!\d)/g);
	find('random fence', /\b(?:pins|pin-update)-(?!TOKEN)[0-9a-f]{24}\b/g);

	// a time within a week of now is this run's own (the seeded chats carry fixed times in the past)
	for (const m of json.matchAll(ISO)) if (Math.abs(Date.now() - Date.parse(m[0])) < 7 * 86_400_000) found.push(`time near now: ${m[0]}`);

	if (json.includes(os.homedir())) found.push(`home folder: ${os.homedir()}`);

	return found;
}
