// The built chat page (ui/apps/chat/dist) has the live store's address baked in (http://127.0.0.1:8124). A spec that serves
// the page itself must never let that reach the person's real store, so it serves a COPY with the address rewritten to its
// own throwaway store:   const dist = pageFor(STORE);   (removed when the spec ends)
// Needs the page built once (cd ui/apps/chat && npm run build); no per-spec VITE_STORE_URL build is needed any more.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../../..');

export const DIST = path.join(root, 'ui/apps/chat/dist');
export const BAKED_STORE = 'http://127.0.0.1:8124';

/** Copies the built page to `dest`, pointing every baked store address at `storeUrl`. */
export function pageCopy(dest, storeUrl) {
	if (!fs.existsSync(path.join(DIST, 'index.html'))) throw new Error('the chat page is not built (cd ui/apps/chat && npm run build)');
	fs.cpSync(DIST, dest, { recursive: true });
	const chunks = path.join(dest, '_app/immutable');

	for (const f of fs.readdirSync(chunks, { recursive: true })) {
		const p = path.join(chunks, f);

		if (!f.endsWith('.js') || !fs.statSync(p).isFile()) continue;
		const text = fs.readFileSync(p, 'utf8');

		if (text.includes(BAKED_STORE)) fs.writeFileSync(p, text.replaceAll(BAKED_STORE, storeUrl));
	}
}

/** A temporary copy of the page that talks to `storeUrl`; returns its folder. */
export function pageFor(storeUrl) {
	const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'margin-page-'));

	pageCopy(dest, storeUrl);
	process.on('exit', () => fs.rmSync(dest, { recursive: true, force: true }));

	return dest;
}
