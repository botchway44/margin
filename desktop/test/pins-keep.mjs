// Workspaces W5 / pins P8: "Keep for this project" and "Keep for all chats" on a pin's page, in the REAL Electron app on a THROWAWAY stack
// (helpers/stack-scripted.mjs: its own store, data folder, ports and a fake loaded model; never :8123 / :8124 / ~/.margin). Build the page first
// (cd ui/apps/chat && npm run build). At 1440, 1024, 768 and 390.
// A chat in a project offers both steps, each a button with one line under it (nothing expands, one decision on the screen at a time); a chat with no
// project offers only "all chats". Nothing moves up before the press: the project's notes.md and me/notes.md do not hold the words until then. A press
// writes the words once (state: the files in the data folder and the store's ladder), copies the old notes into history/ first, and the page then
// says "Kept for this project" with no button left; the pin stays in the chat's list. STATE, not page text: data-testid and the files.
// No horizontal overflow, the right nav, 44px targets at 390 (and where the layout stacks), the two rows stacked top to bottom.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack-scripted.mjs';
import { navKind, navOk } from './helpers/nav.mjs';
import { setViewport } from './helpers/window.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const get = async (p) => (await fetch(STORE + p)).json();
const jpost = (p, body, headers = {}) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const tokenHeader = async () => ({ 'x-margin-ui': (await (await fetch(STORE + '/api/ui-token', { headers: { Origin: UI, 'Sec-Fetch-Site': 'same-origin' } })).json()).token });

const WS = 'keepproj';
const wsDir = path.join(DATA, 'workspaces', WS);
const meFile = path.join(DATA, 'me', 'notes.md');
const PROJECT_CHAT = crypto.randomUUID();
const SOLO_CHAT = crypto.randomUUID();
const OLD_NOTES = '# Working notes\n\n## Decisions\nWe deploy from main.\n';
const FACT = 'The staging server is on the second floor.';

fs.mkdirSync(wsDir, { recursive: true });
fs.writeFileSync(path.join(wsDir, 'workspace.json'), JSON.stringify({ id: WS, name: 'Keep project', project: true, created: 1, colour: null }, null, 1) + '\n');

for (const [id, name, workspaceId] of [[PROJECT_CHAT, 'Project chat', WS], [SOLO_CHAT, 'Solo chat', undefined]]) {
	const root = { id: crypto.randomUUID(), convId: id, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 5000 };
	const user = { id: crypto.randomUUID(), convId: id, role: 'user', type: 'text', content: 'Where is the staging server?', extra: [], parent: root.id, children: [], timestamp: Date.now() - 4000 };
	root.children = [user.id];
	await jpost('/api/conversations/put', { docs: [{ id, name, lastModified: Date.now(), currNode: user.id, ...(workspaceId ? { workspaceId } : {}) }] });
	await jpost('/api/messages/put', { docs: [root, user] });
}

/** A fresh pin in a chat (through the store's own route, as /pin does) and the notes as they were before any press. */
async function seed(conv) {
	const added = await (await jpost('/api/pins/add', { conv, pin: { text: `${FACT} ${crypto.randomBytes(2).toString('hex')}` } }, await tokenHeader())).json();
	return added.pin;
}
const resetNotes = () => {
	fs.mkdirSync(path.join(wsDir, 'history'), { recursive: true });
	fs.writeFileSync(path.join(wsDir, 'notes.md'), OLD_NOTES);
	for (const f of fs.readdirSync(path.join(wsDir, 'history'))) fs.rmSync(path.join(wsDir, 'history', f));
	fs.rmSync(meFile, { force: true });
};
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	const go = (h) => page.evaluate((x) => { location.hash = x; location.reload(); }, h);
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const tall = (locator) => locator.first().evaluate((e) => e.getBoundingClientRect().height >= 43.5);
	const box = (testid) => page.getByTestId(testid).first().evaluate((e) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; });

	for (const width of [1440, 1024, 768, 390]) {
		await setViewport(app, page, width, 900, 500);
		const at = `@${width}`;
		resetNotes();
		const pin = await seed(PROJECT_CHAT);
		await go(`#/memory/chat/${PROJECT_CHAT}/pin/${pin.id}`);
		await page.getByTestId('memory-pin-keep').waitFor({ timeout: 30000 });

		check(`1${at}: a chat in a project offers both steps, each a button`, (await page.getByTestId('memory-pin-keep-project').count()) === 1 && (await page.getByTestId('memory-pin-keep-me').count()) === 1);
		const a = await box('memory-pin-keep-project-row');
		const b = await box('memory-pin-keep-me-row');
		check(`1b${at}: the two rows are stacked top to bottom, inside the screen (no side by side)`, b.top >= a.bottom - 1 && a.left >= 0 && b.right <= width + 1 && Math.abs(a.left - b.left) < 2);
		check(`1c${at}: nothing expands in place and there is no horizontal overflow`, (await page.locator('[data-testid=memory-pin-keep] [aria-expanded]').count()) === 0 && (await noOverflow()));
		check(`1d${at}: the right nav is there`, navOk(await navKind(page), width));
		if (width === 390) check(`1e${at}: both buttons are at least 44px tall`, (await tall(page.getByTestId('memory-pin-keep-project'))) && (await tall(page.getByTestId('memory-pin-keep-me'))));
		check(`2${at}: nothing moved up before a press (project notes and me/notes.md do not hold the words)`, !read(path.join(wsDir, 'notes.md')).includes(pin.text) && !read(meFile).includes(pin.text) && (await get(`/api/pins?conv=${PROJECT_CHAT}`)).ladder.project === true);

		await page.getByTestId('memory-pin-keep-project').click();
		await page.getByTestId('memory-pin-keep-project-done').waitFor({ timeout: 20000 });
		const notes = read(path.join(wsDir, 'notes.md'));
		const ladder = (await get(`/api/pins?conv=${PROJECT_CHAT}`)).ladder;
		check(`3${at}: Keep for this project wrote the words into the project's notes.md once, after the old text`, notes.startsWith(OLD_NOTES.trimEnd()) && notes.split(pin.text).length === 2 && notes.includes(`<!-- pin ${PROJECT_CHAT}/${pin.id} -->`));
		check(`3b${at}: the old notes were copied into history/ first`, fs.readdirSync(path.join(wsDir, 'history')).some((f) => read(path.join(wsDir, 'history', f)) === OLD_NOTES));
		check(`3c${at}: the page now says it is kept and has no button for that step (the other step is still there), and the store's ladder agrees`, (await page.getByTestId('memory-pin-keep-project').count()) === 0 && (await page.getByTestId('memory-pin-keep-me').count()) === 1 && JSON.stringify(ladder.kept[pin.id]) === '["project"]' && (await page.getByTestId('memory-pin-kept-note').count()) === 1);
		check(`3d${at}: me/notes.md was not touched by the project press, and the pin is still in the chat's list`, !read(meFile).includes(pin.text) && (await get(`/api/pins?conv=${PROJECT_CHAT}`)).pins.some((p) => p.id === pin.id));

		await page.getByTestId('memory-pin-keep-me').click();
		await page.getByTestId('memory-pin-keep-me-done').waitFor({ timeout: 20000 });
		check(`4${at}: Keep for all chats wrote the words into me/notes.md`, read(meFile).includes(`- ${pin.text} `) && read(meFile).split(pin.text).length === 2);
		await go(`#/memory/chat/${PROJECT_CHAT}/pin/${pin.id}`);
		await page.getByTestId('memory-pin-keep').waitFor({ timeout: 30000 });
		check(`4b${at}: after a reload both steps still say kept, no button is left, and pressing is impossible (nothing written twice)`, (await page.getByTestId('memory-pin-keep-project-done').count()) === 1 && (await page.getByTestId('memory-pin-keep-me-done').count()) === 1 && (await page.locator('[data-testid^=memory-pin-keep-][data-testid$=-row] button').count()) === 0 && read(path.join(wsDir, 'notes.md')).split(pin.text).length === 2 && (await noOverflow()));

		// a chat with no project: only "all chats"
		const solo = await seed(SOLO_CHAT);
		await go(`#/memory/chat/${SOLO_CHAT}/pin/${solo.id}`);
		await page.getByTestId('memory-pin-keep').waitFor({ timeout: 30000 });
		check(`5${at}: a chat with no project offers only Keep for all chats`, (await page.getByTestId('memory-pin-keep-project').count()) === 0 && (await page.getByTestId('memory-pin-keep-me').count()) === 1 && (await get(`/api/pins?conv=${SOLO_CHAT}`)).ladder.project === false && (await noOverflow()));
		await jpost('/api/pins/remove', { conv: SOLO_CHAT, id: solo.id }, await tokenHeader());
	}
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close().catch(() => {});
	fs.rmSync(profile, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
