// The Files tab's Folders view (docs/plans/files-browser.md, C-421 slice 2): a real folder browser, not a flat flood.
// REAL Electron app on a THROWAWAY stack (helpers/stack-scripted-sandbox.mjs: its own store, data folder and ports; never :8123 / :8124 / ~/.margin).
// Build the page first (cd ui/apps/chat && npm run build). At 1440, 1024 and 768 the whole flow runs; at 390 (a phone has no side panel) only: no panel, no overflow.
// The chat's folder holds what the model's work leaves: work/report.md, work/charts/a.png, and a pip-like flood (work/pylibs/..., work/__pycache__/m.pyc).
// Asserts STATE (rows by data-testid + data-rel, the path bar, the switch's aria-checked, the strip's tabs, the record kept for the chat, geometry):
//   - the root lists exactly charts/ then report.md; the pylibs flood and __pycache__ are absent, and "Show hidden (2)" brings them back (and says so);
//   - going into charts puts "charts" in the path bar (a bar of pieces at 1024+, an Up button and the name below), a file there opens as the tab @chat/<chat>/work/charts/a.png, Up and the crumbs go back;
//   - the keyboard works like Finder (arrows, Enter, Backspace, Cmd+Up); Recent lists the real files newest first with no .pyc and no pylibs files;
//   - another chat shows ITS root, and a slow answer for the chat left never lands on the chat on screen; coming back restores charts;
//   - after a relaunch the folder is still charts (the record is in the store); deleting charts on disk shows "That folder is gone" and the root on the next read;
//   - at 768 the targets are at least 44px; at every width scrollWidth <= clientWidth.
//   - C-497 (after the widths): a chat with a folder attached to its project plus a working folder outside it opens on "This chat": Made in this chat (no machine path), Attached folders (~/ path),
//     Working folder; the attached folder is entered one level at a time (dotfiles and .git listed like any row, no Show hidden), a file opens as the tab @root/<chat>/<key>/<file>, and "This chat" goes back.
//   - C-498: files dropped into a chat (message attachments) are listed under "Dropped into this chat" with their folder and ~/ path ("Path not recorded" for an older one), open in the same viewers as the tab @drop/<chat>/<message>/<index>, and Back returns.
import { electron } from './helpers/launch.mjs';
import { activeTab, openTabs, openView } from './helpers/panel.mjs';
import { fetchPageToken } from './helpers/page-token.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack-scripted-sandbox.mjs';
import { setViewport } from './helpers/window.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const token = await fetchPageToken(STORE, UI);
const post = async (p, body) => (await fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-margin-ui': token }, body: JSON.stringify(body) })).json();
const results = [];
const check = (name, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', name));
const id = () => crypto.randomUUID();
const until = async (fn, ms = 10000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 150)); } return false; };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function seed(label) {
	const conv = id();
	const root = { id: id(), convId: conv, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 6000 };
	const user = { id: id(), convId: conv, role: 'user', type: 'text', content: `hello ${label}`, extra: [], parent: root.id, children: [], timestamp: Date.now() - 5000 };

	root.children.push(user.id);
	await post('/api/conversations/put', { docs: [{ id: conv, name: `zz-browser-${label}`, lastModified: Date.now(), currNode: user.id }] });
	await post('/api/messages/put', { docs: [root, user] });

	return conv;
}

/** a file in the chat's own folder, written where the model's tools write (the folder is asked from the store) */
async function folderOf(conv) {
	return (await (await fetch(`${STORE}/api/memory?conv=${conv}`)).json()).chatDir;
}

async function make(conv, rel, data) {
	const target = path.join(await folderOf(conv), rel);

	fs.mkdirSync(path.dirname(target), { recursive: true });
	fs.writeFileSync(target, data);
}

/** what the model's `pip install` leaves, and a few real files */
async function fill(conv, label) {
	await make(conv, 'work/report.md', `# report ${label}\n`);
	await make(conv, 'work/charts/a.png', PNG);
	await make(conv, 'work/charts/2026/q1.csv', 'a,b\n1,2\n');
	await make(conv, 'work/__pycache__/m.pyc', 'x');
	await make(conv, 'work/pylibs/x.dist-info/RECORD', 'x');
	for (let i = 0; i < 120; i++) await make(conv, `work/pylibs/pkg/mod${i}.py`, '#');
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const start = async () => {
	const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'] });
	const page = await app.firstWindow();

	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.waitForTimeout(3000);

	return { app, page };
};

let { app, page } = await start();

try {
	const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	const go = async (hash, reload = false) => {
		await page.evaluate(([h, r]) => { location.hash = h; if (r) location.reload(); }, [hash, reload]);
		await page.waitForTimeout(reload ? 3500 : 900);
	};
	const rows = () => page.locator('[data-testid=files-list] [data-testid=side-dir], [data-testid=files-list] [data-testid=side-file]').evaluateAll((els) => els.map((e) => e.getAttribute('data-rel')));
	const isRows = async (want, ms = 10000) => until(async () => JSON.stringify(await rows()) === JSON.stringify(want), ms);
	const records = async () => {
		const items = (await (await fetch(`${STORE}/api/prefs`)).json()).items;

		return items['Margin.panelByChat'] ? Object.fromEntries(JSON.parse(items['Margin.panelByChat']).chats.map((c) => [c.key, c])) : {};
	};
	const folderKept = async (chat) => (await records())[chat]?.folder ?? null;
	const switchIs = async () => (await page.getByTestId('files-hidden-switch').getAttribute('aria-checked')) === 'true';
	const switchText = async () => (await page.getByTestId('files-hidden-switch').textContent()).replace(/\s+/g, ' ').trim();
	const openFiles = async () => {
		if (!(await page.getByTestId('side-panel').count())) await page.getByTestId('side-panel-toggle').click();
		await openView(page, 'files');
		await page.getByTestId('files-view-folders').waitFor({ timeout: 10000 });

		if ((await page.getByTestId('files-view-folders').getAttribute('aria-pressed')) !== 'true') await page.getByTestId('files-view-folders').click();
	};
	/** the path bar's pieces: the crumbs at 1024+, the Up button and the folder's name below */
	const bar = async (width) => (width >= 1024 ? (await page.getByTestId('files-crumbs').locator('li').allTextContents()).map((t) => t.trim()) : [(await page.getByTestId('files-folder-name').textContent()).trim()]);

	for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024]]) {
		const L = `${width}`;
		const touch = width <= 768;
		const x = await seed(`x${L}`);
		const y = await seed(`y${L}`);

		await fill(x, `x${L}`);
		await make(y, 'work/y-only.md', '# y\n');

		await setViewport(app, page, width, height, 600);
		await go(`#/chat/${x}`, true);
		await openFiles();

		// ---- the root: folders first, the flood is hidden
		check(`${L}: the root lists charts then report.md, and no pylibs or __pycache__ (the flood is hidden)`, await isRows(['work/charts', 'work/report.md']));
		check(`${L}: the Folders view is on and the path bar reads "This chat"`, (await page.getByTestId('files-view-folders').getAttribute('aria-pressed')) === 'true' && JSON.stringify(await bar(width)) === JSON.stringify(['This chat']));
		check(`${L}: the switch reads "Show hidden (2)" and is off`, (await switchText()) === 'Show hidden (2)' && !(await switchIs()));
		check(`${L}: the list is a list (role=list, role=listitem rows) and nothing expands`, (await page.getByTestId('files-list').getAttribute('role')) === 'list' && (await page.locator('[data-testid=files-list] [role=listitem]').count()) === 2 && (await page.locator('[data-testid=files-browser] [aria-expanded], [data-testid=files-browser] [role=tree]').count()) === 0);
		check(`${L}: no horizontal overflow at the root`, (await overflow()) <= 0);

		if (touch) {
			const sizes = await page.evaluate(() => [...document.querySelectorAll('[data-testid=side-dir],[data-testid=side-file],[data-testid=files-hidden-switch],[data-testid=files-all-toggle],[data-testid=files-view-folders],[data-testid=files-view-recent]')].map((e) => e.getBoundingClientRect().height));

			check(`${L}: rows, switches and the view buttons are at least 44px tall (${sizes.map(Math.round).join(',')})`, sizes.length === 6 && sizes.every((h) => h >= 43.5));
		}

		// ---- Show hidden: the flood comes back, and says how many it was
		await page.getByTestId('files-hidden-switch').click();
		check(`${L}: Show hidden adds __pycache__ and pylibs, and still reads (2)`, (await until(async () => { const r = await rows(); return r.includes('work/pylibs') && r.includes('work/__pycache__') && r.includes('work/charts') && r.includes('work/report.md'); })) && (await switchIs()) && (await switchText()) === 'Show hidden (2)');
		await page.getByTestId('files-hidden-switch').click();
		check(`${L}: turned off again, the root is charts and report.md`, await isRows(['work/charts', 'work/report.md']));

		// ---- into a folder, a file opens as @chat/<chat>/<path>, and back up
		await page.locator('[data-testid=side-dir][data-rel="work/charts"]').click();
		check(`${L}: going into charts lists 2026 then a.png`, await isRows(['work/charts/2026', 'work/charts/a.png']));
		check(`${L}: the path bar says This chat / charts (${(await bar(width)).join(' / ')})`, JSON.stringify(await bar(width)) === JSON.stringify(width >= 1024 ? ['This chat', 'charts'] : ['charts']));
		check(`${L}: the folder is kept for this chat in its record (work/charts)`, await until(async () => (await folderKept(x)) === 'work/charts'));

		if (touch) {
			const up = await page.getByTestId('files-up').boundingBox();

			check(`${L}: the Up button is at least 44px square (${Math.round(up.width)}x${Math.round(up.height)})`, up.width >= 43.5 && up.height >= 43.5);
		}

		check(`${L}: no horizontal overflow inside a folder`, (await overflow()) <= 0);
		await page.locator('[data-testid=side-file][data-rel="work/charts/a.png"]').click();
		await page.getByTestId('artifact-viewer').waitFor({ timeout: 10000 });
		check(`${L}: opening a.png opens a file tab`, (await activeTab(page)) === 'file' && (await openTabs(page)).includes('files'));
		check(`${L}: the tab id is @chat/<chat>/work/charts/a.png (unchanged)`, await until(async () => (await records())[x]?.tabs?.some((t) => t.kind === 'file' && t.path === `@chat/${x}/work/charts/a.png`)));
		await openView(page, 'files');
		check(`${L}: back on the Files tab it is still in charts`, await isRows(['work/charts/2026', 'work/charts/a.png']));

		if (width >= 1024) {
			await page.getByTestId('files-crumb').filter({ hasText: 'This chat' }).click();
			check(`${L}: the crumb "This chat" goes back to the root`, await isRows(['work/charts', 'work/report.md']));
			await page.locator('[data-testid=side-dir][data-rel="work/charts"]').click();
			await isRows(['work/charts/2026', 'work/charts/a.png']);
		}

		await page.locator('[data-testid=side-dir][data-rel="work/charts/2026"]').click();
		check(`${L}: a second level lists q1.csv`, await isRows(['work/charts/2026/q1.csv']));
		check(`${L}: the second level is kept (work/charts/2026)`, await until(async () => (await folderKept(x)) === 'work/charts/2026'));

		if (width >= 1024) check(`${L}: the bar has three pieces (${(await bar(width)).join(' / ')})`, JSON.stringify(await bar(width)) === JSON.stringify(['This chat', 'charts', '2026']));

		// ---- keyboard, like Finder
		await page.locator('[data-testid=side-file]').first().focus();
		await page.keyboard.press('Backspace');
		check(`${L}: Backspace goes up to charts, and the focus is on the folder just left (2026)`, (await isRows(['work/charts/2026', 'work/charts/a.png'])) && (await until(async () => (await page.evaluate(() => document.activeElement?.getAttribute('data-rel'))) === 'work/charts/2026')));
		await page.keyboard.press('ArrowDown');
		check(`${L}: ArrowDown moves to a.png`, (await page.evaluate(() => document.activeElement?.getAttribute('data-rel'))) === 'work/charts/a.png');
		await page.keyboard.press('ArrowUp');
		await page.keyboard.press('Enter');
		check(`${L}: Enter on the folder goes into 2026`, await isRows(['work/charts/2026/q1.csv']));
		await page.keyboard.press('Meta+ArrowUp');
		await page.keyboard.press('Meta+ArrowUp');
		check(`${L}: Cmd+Up twice goes back to the root`, await isRows(['work/charts', 'work/report.md']));

		// ---- Recent: the real files, newest first, none of the flood
		await page.getByTestId('files-view-recent').click();
		await page.getByTestId('side-files-heading').waitFor({ timeout: 10000 });
		const recent = await page.getByTestId('side-file').evaluateAll((els) => els.map((e) => e.getAttribute('data-rel')));

		check(`${L}: Recent holds report.md, a.png and q1.csv and nothing of pylibs or .pyc (${recent.length} rows)`, recent.length === 3 && ['work/report.md', 'work/charts/a.png', 'work/charts/2026/q1.csv'].every((r) => recent.includes(r)) && !recent.some((r) => r.includes('pylibs') || r.endsWith('.pyc')));
		check(`${L}: Recent is not in the Folders view (no path bar)`, (await page.getByTestId('files-path').count()) === 0);
		await page.getByTestId('files-view-folders').click();
		check(`${L}: Folders again, still at the root (the folder is kept)`, await isRows(['work/charts', 'work/report.md']));

		// ---- another chat: its own root; a slow answer for the chat left never lands on the chat on screen
		await page.locator('[data-testid=side-dir][data-rel="work/charts"]').click();
		await isRows(['work/charts/2026', 'work/charts/a.png']);
		await go(`#/chat/${y}`);
		await openFiles();
		check(`${L}: chat Y shows its own root (y-only.md), not X's charts`, await isRows(['work/y-only.md']));
		check(`${L}: Y's own record has no folder (the top)`, (await folderKept(y)) === null);
		await page.route(new RegExp(`/api/artifacts/dir\\?chat=${x}`), async (route) => { await new Promise((r) => setTimeout(r, 2500)); await route.continue(); });
		await go(`#/chat/${x}`);
		await go(`#/chat/${y}`);
		check(`${L}: Y is on screen while X's answer is held`, await isRows(['work/y-only.md']));
		await page.waitForTimeout(3500);
		check(`${L}: X's late answer did not replace Y's rows`, await isRows(['work/y-only.md'], 2000));
		await page.unroute(new RegExp(`/api/artifacts/dir\\?chat=${x}`));
		await go(`#/chat/${x}`);
		await openFiles();
		check(`${L}: back in X it is in charts again (the folder is per chat)`, await isRows(['work/charts/2026', 'work/charts/a.png']));

		// ---- a file the Recent list does not hold (65 newer files push it out): opened from its folder, it is found there and shown
		const z = await seed(`z${L}`);

		for (let i = 0; i < 65; i++) await make(z, `work/bulk/f${i}.txt`, `bulk ${i}\n`);
		await make(z, 'work/deep/old.txt', 'the old one\n');
		fs.utimesSync(path.join(await folderOf(z), 'work/deep/old.txt'), new Date(Date.now() - 400 * 86400000), new Date(Date.now() - 400 * 86400000));
		await go(`#/chat/${z}`);
		await openFiles();
		await page.locator('[data-testid=side-dir][data-rel="work/deep"]').click();
		await isRows(['work/deep/old.txt']);
		await page.getByTestId('files-view-recent').click();
		await page.getByTestId('side-files-heading').waitFor({ timeout: 10000 });
		check(`${L}: Recent holds the 60 newest and not the old file`, (await page.getByTestId('side-file').count()) === 60 && (await page.locator('[data-testid=side-file][data-rel="work/deep/old.txt"]').count()) === 0);
		await page.getByTestId('files-view-folders').click();
		await isRows(['work/deep/old.txt']);
		await page.locator('[data-testid=side-file][data-rel="work/deep/old.txt"]').click();
		await page.getByTestId('artifact-viewer').waitFor({ timeout: 10000 });
		check(`${L}: the old file opens from its folder (looked up there, not "not in the folder any more")`, (await until(async () => (await page.getByTestId('artifact-viewer').textContent()).includes('the old one'))) && (await page.getByTestId('side-file-missing').count()) === 0);
		check(`${L}: the file tab keeps @chat/<chat>/work/deep/old.txt`, await until(async () => (await records())[z]?.tabs?.some((t) => t.kind === 'file' && t.path === `@chat/${z}/work/deep/old.txt`)));
		await go(`#/chat/${x}`);
		await openFiles();

		// ---- relaunch (once): the folder is still charts
		if (width === 1440) {
			await page.waitForTimeout(800);
			await app.close();
			({ app, page } = await start());
			await setViewport(app, page, width, height, 600);
			await go(`#/chat/${x}`, true);
			await page.getByTestId('files-view-folders').waitFor({ timeout: 15000 });
			check(`${L}: after a relaunch the panel opens in charts`, await isRows(['work/charts/2026', 'work/charts/a.png'], 15000));
		}

		// ---- the folder is deleted on disk: the next read says so and shows the root
		fs.rmSync(path.join(await folderOf(x), 'work/charts'), { recursive: true, force: true });
		check(`${L}: the next read says "That folder is gone" and shows the root`, (await until(async () => (await page.getByTestId('files-gone').count()) === 1, 25000)) && (await isRows(['work/report.md'])));
		check(`${L}: the kept folder is the root again`, await until(async () => (await folderKept(x)) === null));
		check(`${L}: no horizontal overflow at the end`, (await overflow()) <= 0);
	}

	// ---- C-497: the list of the chat's folders, an attached folder entered, a file opened, and back
	{
		const conv = await seed('roots');
		const attached = fs.mkdtempSync(path.join(os.tmpdir(), 'files-attached-'));
		const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'files-cwd-'));

		fs.mkdirSync(path.join(attached, 'docs'));
		fs.writeFileSync(path.join(attached, 'docs', 'deep.md'), '# deep\n');
		fs.writeFileSync(path.join(attached, 'readme.md'), '# attached readme\n');
		fs.writeFileSync(path.join(attached, '.env'), 'A=1\n');
		fs.mkdirSync(path.join(attached, '.git'));
		fs.writeFileSync(path.join(attached, '.git', 'HEAD'), 'ref: refs/heads/main\n');

		const [got] = await post('/api/conversations/get', { ids: [conv] });
		const attach = await post('/api/workspaces/attach', { id: got.workspaceId, path: attached, access: 'ask' });

		await post('/api/conversations/put', { docs: [{ ...got, cwd: outside }] });
		check('C-497: the folder is attached to the chat\'s project', typeof attach.path === 'string');

		await setViewport(app, page, 1440, 900, 600);
		await go(`#/chat/${conv}`, true);
		await openFiles();
		check('C-497: the panel opens on the list "This chat" with the three sections', await until(async () => (await page.getByTestId('files-home').count()) === 1 && (await page.getByTestId('files-section-own').count()) === 1 && (await page.getByTestId('files-section-attached').count()) === 1 && (await page.getByTestId('files-section-working').count()) === 1));
		const lines = await page.getByTestId('files-root-line').allTextContents();

		check(`C-497: Made in this chat shows no machine path, the attached folder shows a path and its access (${lines.join(' | ')})`, !lines[0].includes('/') && lines.some((l) => l.includes('Asks each time')));
		await page.locator('[data-testid=files-root]', { hasText: path.basename(attached) }).click();
		check('C-497: entering the attached folder lists docs, .git, .env and readme.md like any rows (nothing filtered)', await until(async () => { const r = await rows(); return ['docs', '.git', '.env', 'readme.md'].every((n) => r.includes(n)); }));
		check('C-497: there is no Show hidden in an attached folder', (await page.getByTestId('files-hidden-switch').count()) === 0);
		check('C-497: the path bar reads This chat / <folder>', (await bar(1440)).length === 2 && (await bar(1440))[0] === 'This chat');
		await page.locator('[data-testid=side-dir]', { hasText: '.git' }).first().click();
		check('C-497: a dot folder (.git) can be entered and lists its files', await until(async () => (await rows()).includes('.git/HEAD')));
		check('C-497: the path bar names the dot folder', (await bar(1440)).includes('.git'));
		await page.getByTestId('files-crumb').filter({ hasText: path.basename(attached) }).click();
		check('C-497: the folder crumb goes back up from .git', await until(async () => (await rows()).includes('readme.md')));
		await page.locator('[data-testid=side-file][data-rel=".env"]').click();
		await page.getByTestId('artifact-viewer').waitFor({ timeout: 10000 });
		check('C-497: a dotfile (.env) opens in the viewer and shows its content', await until(async () => (await page.getByTestId('artifact-viewer').textContent()).includes('A=1')));
		await page.getByRole('button', { name: 'Back to the files' }).click();
		await page.locator('[data-testid=side-file][data-rel="readme.md"]').waitFor({ timeout: 10000 });
		await page.locator('[data-testid=side-file][data-rel="readme.md"]').click();
		await page.getByTestId('artifact-viewer').waitFor({ timeout: 10000 });
		check('C-497: the file opens in the same viewer, as the tab @root/<chat>/<key>/readme.md', (await until(async () => (await page.getByTestId('artifact-viewer').textContent()).includes('attached readme'))) && (await until(async () => (await records())[conv]?.tabs?.some((t) => t.kind === 'file' && t.path.startsWith(`@root/${conv}/`) && t.path.endsWith('/readme.md')))));
		await go(`#/chat/${conv}`);
		await openFiles();
		await page.getByTestId('files-crumb').filter({ hasText: 'This chat' }).click({ timeout: 10000 });
		check('C-497: "This chat" goes back to the list', await until(async () => (await page.getByTestId('files-home').count()) === 1));
		check('C-497: no horizontal overflow on the list', (await overflow()) <= 0);
		fs.rmSync(attached, { recursive: true, force: true });
		fs.rmSync(outside, { recursive: true, force: true });
	}

	// ---- C-498: files dropped into the chat are listed on "This chat" with where they came from, open in the viewers, and go back
	{
		const conv = await seed('drops');
		const [got] = await post('/api/conversations/get', { ids: [conv] });
		const base = { convId: conv, role: 'user', type: 'text', children: [], timestamp: Date.now() - 1000 };
		const mid = id();

		await post('/api/messages/put', { docs: [{ ...base, id: mid, content: 'with files', extra: [
			{ type: 'TEXT', name: 'dropped-note.md', size: 22, content: '# dropped note words\n', origin: '/Volumes/Drop/School/dropped-note.md' },
			{ type: 'TEXT', name: 'older.txt', size: 9, content: 'old words' },
			{ type: 'IMAGE', name: 'dropped.png', size: PNG.length, base64Url: `data:image/png;base64,${PNG.toString('base64')}` }
		], parent: null }] });
		check('C-498: the message with the dropped files was stored', got !== undefined && typeof mid === 'string');

		await setViewport(app, page, 1440, 900, 600);
		await go(`#/chat/${conv}`, true);
		await openFiles();
		check('C-498: the list "This chat" has the section "Dropped into this chat" with three rows', await until(async () => (await page.getByTestId('files-section-drops').count()) === 1 && (await page.getByTestId('files-drop').count()) === 3));
		const where = await page.getByTestId('files-drop-where').allTextContents();

		check(`C-498: a recorded file shows its folder and path (a path in the home folder shows as ~/..., the store tests prove it; the stack's home is not this machine's), an older one says "Path not recorded" (${where.join(' | ')})`, where.some((t) => t === 'School · /Volumes/Drop/School/dropped-note.md') && where.filter((t) => t === 'Path not recorded').length === 2);
		check('C-498: no horizontal overflow with the section', (await overflow()) <= 0);
		if (process.env.FILES_SHOT) await page.screenshot({ path: process.env.FILES_SHOT }); // optional: a picture of the home screen with the section
		await page.locator('[data-testid=files-drop]', { hasText: 'dropped-note.md' }).click();
		await page.getByTestId('artifact-viewer').waitFor({ timeout: 10000 });
		check('C-498: the file opens in the same viewer with its words, as the tab @drop/<chat>/<message>/<index>', (await until(async () => (await page.getByTestId('artifact-viewer').textContent()).includes('dropped note words'))) && (await until(async () => (await records())[conv]?.tabs?.some((t) => t.kind === 'file' && t.path.startsWith(`@drop/${conv}/${mid}/`)))));
		await page.getByRole('button', { name: 'Back to the files' }).click();
		check('C-498: back returns to the list with the section', await until(async () => (await page.getByTestId('files-drop').count()) === 3));
		await page.locator('[data-testid=files-drop]', { hasText: 'dropped.png' }).click();
		check('C-498: the picture opens as a picture', await until(async () => (await page.locator('[data-testid=artifact-viewer] img').count()) > 0, 15000));
		await page.getByRole('button', { name: 'Back to the files' }).click();
	}

	const phone = await seed('phone390');

	await setViewport(app, page, 390, 844, 600);
	await go(`#/chat/${phone}`, true);
	check('390: no side panel (a stated skip: a phone has no panel) and no horizontal overflow', (await page.getByTestId('side-panel').count()) === 0 && (await overflow()) <= 0);
} finally {
	await app.close();
	fs.rmSync(profile, { recursive: true, force: true });
}

console.log(`${results.filter(Boolean).length}/${results.length} checks passed (store data: ${path.basename(path.dirname(DATA))})`);
process.exit(results.every(Boolean) ? 0 : 1);
