// Per-chat side panel, slice 1 (docs/plans/per-chat-panel.md): the PAGE remembers each chat's panel. REAL Electron app on a THROWAWAY stack
// (helpers/stack-scripted-sandbox.mjs: its own store, data folder and ports; never :8123 / :8124 / ~/.margin). Build the page first (cd ui/apps/chat && npm run build).
// Asserts STATE (the panel and viewer test ids, the active tab as the strip reports it, the record in the settings file), never page text.
// The panel is one tab strip (docs/plans/panel-tabs.md): a file is a tab of its own, a view (Tasks, Logs) is chosen from the views button. At 1440, 1024 and 768 the flow runs;
// at 390 (a phone has no side panel) only: no panel, no horizontal overflow, and the record made at 1440 is still there.
//   - chat A: open the panel on a file; chat B (made now) is clean: panel closed; B opens Tasks; back to A: its panel open on the SAME file tab; back to B: Tasks;
//   - the new-chat page is clean, and opening a panel there does not touch A or B;
//   - the settings file holds one record per chat under Margin.panelByChat, the two old global keys are gone, the width key is untouched;
//   - after a reload (the page side of a restart) A's panel is open on its file again and a chat never opened is clean.
// The browser part of the plan (native tabs per chat) is slice 2 and is not tested here.
import { electron } from './helpers/launch.mjs';
import { showAllFiles } from './helpers/panel.mjs';
import { DATA, STORE, UI_RE } from './helpers/stack-scripted-sandbox.mjs';
import { setViewport } from './helpers/window.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const post = (p, body) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const results = [];
const check = (name, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', name));
const id = () => crypto.randomUUID();

const WORK = path.join(DATA, 'sandbox', 'work');
const FILE_A = 'panel-a.md';
const FILE_B = 'panel-b.md';
fs.mkdirSync(WORK, { recursive: true });
fs.writeFileSync(path.join(WORK, FILE_A), '# A\n\nthe first chat\'s file\n');
fs.writeFileSync(path.join(WORK, FILE_B), '# B\n\nthe second chat\'s file\n');

async function seed(label) {
	const conv = id();
	const root = { id: id(), convId: conv, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 6000 };
	const user = { id: id(), convId: conv, role: 'user', type: 'text', content: `hello ${label}`, extra: [], parent: root.id, children: [], timestamp: Date.now() - 5000 };

	root.children.push(user.id);
	await post('/api/conversations/put', { docs: [{ id: conv, name: `zz-per-chat-panel-${label}`, lastModified: Date.now(), currNode: user.id }] });
	await post('/api/messages/put', { docs: [root, user] });

	return conv;
}

const prefs = async () => (await (await fetch(`${STORE}/api/prefs`)).json()).items;
const records = async () => {
	const text = (await prefs())['Margin.panelByChat'];

	return text ? Object.fromEntries(JSON.parse(text).chats.map((c) => [c.key, c])) : {};
};
const until = async (check_, ms = 8000) => {
	const end = Date.now() + ms;

	while (Date.now() < end) {
		if (await check_()) return true;

		await new Promise((r) => setTimeout(r, 150));
	}

	return false;
};

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'] });

try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.waitForTimeout(3000);

	// the two old global keys, as an earlier version left them: the first start with this code must remove them
	await post('/api/prefs', { key: 'Margin.sidePanelOpen', value: '1' });
	await post('/api/prefs', { key: 'Margin.sidePanelTab', value: 'logs' });
	await post('/api/prefs', { key: 'Margin.sidePanelWidth', value: '470' });

	const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	const panelOpen = async () => (await page.getByTestId('side-panel').count()) === 1;
	/** the active tab as the strip reports it (a name at every width: under 1024 px the tabs are one button) */
	const selected = async () => [await page.getByTestId('side-strip').getAttribute('data-active')].filter(Boolean);
	const openView = async (view) => { await page.getByTestId('panel-views').click(); await page.getByTestId(`panel-view-${view}`).click(); };
	const viewing = () => page.getByTestId('artifact-viewer').count();
	const go = async (hash, reload = false) => {
		await page.evaluate(([h, r]) => { location.hash = h; if (r) location.reload(); }, [hash, reload]);
		await page.waitForTimeout(reload ? 3500 : 900);
	};
	const openFile = async (name) => {
		if (!(await panelOpen())) await page.getByTestId('side-panel-toggle').click();
		await openView('files');
		await showAllFiles(page); // these files are in the sandbox folder, not the chat's own
		await page.getByTestId('side-file').filter({ hasText: name }).first().click();
		await page.getByTestId('artifact-viewer').waitFor({ timeout: 10000 });
	};

	let first = true;

	for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024]]) {
		const label = `${width}`;
		const a = await seed(`a${label}`);
		const b = await seed(`b${label}`);

		await setViewport(app, page, width, height, 600);
		await go(`#/chat/${a}`, true);
		check(`${label}: a chat the panel was never opened in is clean: panel closed`, !(await panelOpen()));

		await openFile(FILE_A);
		check(`${label}: A's panel is open on a file tab`, (await panelOpen()) && (await selected()).join() === 'file' && (await viewing()) === 1);
		check(`${label}: no horizontal overflow with the panel open`, (await overflow()) <= 0);
		check(`${label}: the record for A is in the settings file: open, a file tab for ${FILE_A} (the Files list tab beside it), active`, await until(async () => { const r = (await records())[a]; return r?.open === true && r.tabs?.[r.active]?.kind === 'file' && r.tabs[r.active].path?.endsWith(FILE_A) && r.tabs.some((t) => t.kind === 'view' && t.view === 'files'); }));

		await go(`#/chat/${b}`);
		check(`${label}: chat B starts clean: panel closed`, !(await panelOpen()));

		await page.getByTestId('side-panel-toggle').click();
		await openView('tasks');
		check(`${label}: B opens the Tasks tab`, (await panelOpen()) && (await selected()).join() === 'tasks' && (await viewing()) === 0);

		await go(`#/chat/${a}`);
		check(`${label}: back in A its panel is open on the same file tab (not B's Tasks)`, (await panelOpen()) && (await selected()).join() === 'file' && (await viewing()) === 1);

		await go(`#/chat/${b}`);
		check(`${label}: back in B the Tasks tab is still the one`, (await panelOpen()) && (await selected()).join() === 'tasks');

		await go('#/');
		check(`${label}: the new-chat page is clean: panel closed`, !(await panelOpen()));
		await page.getByTestId('side-panel-toggle').click();
		await openView('logs');
		await go(`#/chat/${a}`);
		check(`${label}: what was opened on the new-chat page did not reach A`, (await selected()).join() === 'file' && (await viewing()) === 1);

		const r = await records();

		check(`${label}: one record per chat; the new-chat page has none`, Boolean(r[a]) && Boolean(r[b]) && !Object.keys(r).some((k) => /draft|new/i.test(k)));
		check(`${label}: B's record is the Tasks view tab alone`, r[b]?.tabs?.length === 1 && r[b].tabs[0].kind === 'view' && r[b].tabs[0].view === 'tasks');

		await go(`#/chat/${a}`, true);
		check(`${label}: after a reload A's panel is open on its file tab again`, (await panelOpen()) && (await selected()).join() === 'file' && (await viewing()) === 1);
		await go(`#/chat/${await seed(`never${label}`)}`);
		check(`${label}: a chat never opened is clean after the reload`, !(await panelOpen()));

		if (first) {
			const items = await prefs();

			check('the two old global keys are gone and the width is as it was', items['Margin.sidePanelOpen'] === undefined && items['Margin.sidePanelTab'] === undefined && items['Margin.sidePanelWidth'] === '470');
			first = false;
		}

		await go(`#/chat/${a}`);
		await page.getByTestId('side-panel').getByRole('button', { name: 'Close the side panel' }).click();
		check(`${label}: closing A's panel is kept for A`, await until(async () => (await records())[a]?.open === false));
		await go(`#/chat/${b}`);
		check(`${label}: and B's panel is still open`, await panelOpen());
	}

	// a phone has no side panel: nothing opens, nothing overflows, and the records made above are untouched
	const phone = await seed('a390');
	const before = JSON.stringify(Object.keys(await records()).sort());

	await setViewport(app, page, 390, 844, 600);
	await go(`#/chat/${phone}`, true);
	check('390: no side panel and no horizontal overflow', !(await panelOpen()) && (await overflow()) <= 0);
	check('390: the records of the other chats are untouched', JSON.stringify(Object.keys(await records()).sort()) === before);
} finally {
	await app.close();
	fs.rmSync(profile, { recursive: true, force: true });
}

console.log(`${results.filter(Boolean).length}/${results.length} checks passed (store data: ${path.basename(path.dirname(DATA))})`);
process.exit(results.every(Boolean) ? 0 : 1);
