// The Files view belongs to the chat on screen (owner report 2026-12-15: it listed every file of the shared sandbox folder, in a chat that made none of them).
// REAL Electron app on a THROWAWAY stack (helpers/stack-scripted-sandbox.mjs: its own store, data folder and ports; never :8123 / :8124 / ~/.margin).
// Build the page first (cd ui/apps/chat && npm run build). At 1440, 1024 and 768 the whole flow runs; at 390 (a phone has no side panel) only: no panel, no overflow.
// These are the Recent view's flat lists (the Folders view, the default, has its own spec: files-browser.mjs).
// Asserts STATE (the rows' names as data-testid=side-file reports them, the headings, the switch's aria-pressed, the strip's active tab, the record kept for the chat):
//   - chat X and chat Y each made a different file in their own folder: X's Files lists only X's, Y's only Y's; the old sandbox file is in neither;
//   - a chat in a project lists its own file under "This chat" and the project's OTHER chats' files under "Project", each row naming the chat; a chat outside it shows none of them;
//   - a chat with no files says so; "All files" (off by default, off again for the next chat) shows the old whole-sandbox list and opens its files as a tab;
//   - opening a chat's file opens a file tab (the record keeps `@chat/<chat>/<path>`), and a project file opens the same way;
//   - the Files tab follows the chat: with the panel open, going to the other chat shows ITS files; a phone has no panel; no horizontal overflow; touch targets are 44px.
import { electron } from './helpers/launch.mjs';
import { activeTab, openView, showAllFiles, showRecentFiles } from './helpers/panel.mjs';
import { fetchPageToken } from './helpers/page-token.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack-scripted-sandbox.mjs';
import { setViewport } from './helpers/window.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const token = await fetchPageToken(STORE, UI);
const post = async (p, body, withToken = false) => (await fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json', ...(withToken ? { 'x-margin-ui': token } : {}) }, body: JSON.stringify(body) })).json();
const results = [];
const check = (name, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', name));
const id = () => crypto.randomUUID();
const until = async (fn, ms = 10000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 150)); } return false; };

const WORK = path.join(DATA, 'sandbox', 'work');
fs.mkdirSync(WORK, { recursive: true });
fs.writeFileSync(path.join(WORK, 'sandbox-old.md'), '# an old file from the shared sandbox folder\n');

async function seed(label, project) {
	const conv = id();
	const root = { id: id(), convId: conv, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 6000 };
	const user = { id: id(), convId: conv, role: 'user', type: 'text', content: `hello ${label}`, extra: [], parent: root.id, children: [], timestamp: Date.now() - 5000 };

	root.children.push(user.id);
	await post('/api/conversations/put', { docs: [{ id: conv, name: `zz-files-${label}`, lastModified: Date.now(), currNode: user.id }] });
	await post('/api/messages/put', { docs: [root, user] });

	if (project) await post('/api/workspaces/move', { conv, to: project }, true);

	return conv;
}

/** a file in the chat's own folder, written where the model's tools write (the folder is asked from the store: it moves with the chat's project) */
async function make(conv, rel, text) {
	const folder = (await (await fetch(`${STORE}/api/memory?conv=${conv}`)).json()).chatDir;
	const target = path.join(folder, rel);

	fs.mkdirSync(path.dirname(target), { recursive: true });
	fs.writeFileSync(target, text);
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'] });

try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.waitForTimeout(3000);

	const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	const go = async (hash, reload = false) => {
		await page.evaluate(([h, r]) => { location.hash = h; if (r) location.reload(); }, [hash, reload]);
		await page.waitForTimeout(reload ? 3500 : 900);
	};
	const names = () => page.getByTestId('side-file').evaluateAll((els) => els.map((e) => e.querySelector('span span')?.textContent?.trim()));
	const listed = async (want) => until(async () => JSON.stringify((await names()).sort()) === JSON.stringify([...want].sort()));
	const toggle = () => page.getByTestId('files-all-toggle');
	const pressed = async () => (await toggle().getAttribute('aria-pressed')) === 'true';
	const records = async () => {
		const items = (await (await fetch(`${STORE}/api/prefs`)).json()).items;

		return items['Margin.panelByChat'] ? Object.fromEntries(JSON.parse(items['Margin.panelByChat']).chats.map((c) => [c.key, c])) : {};
	};

	for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024]]) {
		const L = `${width}`;
		const project = (await post('/api/workspaces/create', { name: 'School' }, true)).id; // one project per width: the groups never carry the last width's chats
		const x = await seed(`x${L}`);
		const y = await seed(`y${L}`);
		const empty = await seed(`empty${L}`);
		const p1 = await seed(`p1${L}`, project);
		const p2 = await seed(`p2${L}`, project);

		await make(x, 'work/x-only.md', '# made in chat X\n');
		await make(y, 'work/y-only.csv', 'a,b\n1,2\n');
		await make(p1, 'work/p1-own.md', '# p1\n');
		await make(p2, 'work/p2-shared.md', '# made in the other project chat\n');
		await make(p2, 'work/downloads/p2-saved.pdf', 'not really a pdf');

		await setViewport(app, page, width, height, 600);
		await go(`#/chat/${x}`, true);
		await page.getByTestId('side-panel-toggle').click();
		await openView(page, 'files');
		await showRecentFiles(page);
		await page.getByTestId('side-files').waitFor({ timeout: 10000 });
		check(`${L}: chat X lists only the file X made (not Y's, not the sandbox's)`, await listed(['x-only.md']));
		check(`${L}: the heading says This chat, there is no Project group, All files is off`, (await page.getByTestId('side-files-heading').textContent()).trim() === 'This chat' && (await page.getByTestId('side-files-project-heading').count()) === 0 && !(await pressed()));
		const shown = await page.getByTestId('side-file').first().textContent();

		check(`${L}: the row shows a path inside the chat folder, not a machine path`, shown.includes('work/x-only.md') && !shown.includes(DATA) && !shown.includes('@chat'));
		check(`${L}: no horizontal overflow`, (await overflow()) <= 0);

		if (width <= 768) {
			const sizes = await page.evaluate(() => [...document.querySelectorAll('[data-testid=side-file],[data-testid=files-all-toggle]')].map((e) => e.getBoundingClientRect().height));

			check(`${L}: the rows and the switch are at least 44px tall (${sizes.map(Math.round).join(',')})`, sizes.length === 2 && sizes.every((h) => h >= 43.5));
		}

		await page.getByTestId('side-file').first().click();
		await page.getByTestId('artifact-viewer').waitFor({ timeout: 10000 });
		check(`${L}: opening X's file opens a file tab`, (await activeTab(page)) === 'file');
		check(`${L}: the file is shown`, await until(async () => (await page.getByTestId('artifact-viewer').textContent()).includes('made in chat X')));
		check(`${L}: the record keeps @chat/<chat>/<path> for the tab`, await until(async () => { const r = (await records())[x]; return r?.tabs?.some((t) => t.kind === 'file' && t.path === `@chat/${x}/work/x-only.md`); }));

		// the Files tab follows the chat: Y (its panel was never opened) opens Files and sees only its own
		await go(`#/chat/${y}`);
		await page.getByTestId('side-panel-toggle').click();
		await openView(page, 'files');
		await showRecentFiles(page);
		check(`${L}: chat Y lists only the file Y made`, await listed(['y-only.csv']));

		await go(`#/chat/${empty}`);
		await page.getByTestId('side-panel-toggle').click();
		await openView(page, 'files');
		await showRecentFiles(page);
		check(`${L}: a chat with no files says so and lists none`, (await until(async () => (await page.getByTestId('side-files-empty').count()) === 1)) && (await page.getByTestId('side-file').count()) === 0);

		// a project chat: its own file, then the project's other chat's files (in the folder's downloads too), never a chat outside the project
		await go(`#/chat/${p1}`);
		await page.getByTestId('side-panel-toggle').click();
		await openView(page, 'files');
		await showRecentFiles(page);
		check(`${L}: a project chat lists its own file and the project's other chats' files`, await listed(['p1-own.md', 'p2-shared.md', 'p2-saved.pdf']));
		const heads = await page.evaluate(() => [...document.querySelectorAll('[data-testid=side-files-heading],[data-testid=side-files-project-heading]')].map((e) => e.textContent.replace(/\s+/g, ' ').trim()));

		check(`${L}: the groups are This chat and Project · School (${heads.join(' | ')})`, heads[0] === 'This chat' && /^Project\s*·\s*School$/.test(heads[1]));
		const project_rows = await page.getByTestId('side-file').evaluateAll((els) => els.map((e) => e.textContent));

		check(`${L}: a project file names the chat that made it`, project_rows.filter((t) => t.includes(`zz-files-p2${L}`)).length === 2);
		await page.getByTestId('side-file').filter({ hasText: 'p2-shared.md' }).first().click();
		await page.getByTestId('artifact-viewer').waitFor({ timeout: 10000 });
		check(`${L}: a project file opens as a tab and shows its text`, (await activeTab(page)) === 'file' && (await until(async () => (await page.getByTestId('artifact-viewer').textContent()).includes('other project chat'))));
		check(`${L}: the record keeps the project file's own chat in its path`, await until(async () => (await records())[p1]?.tabs?.some((t) => t.kind === 'file' && t.path === `@chat/${p2}/work/p2-shared.md`)));
		await openView(page, 'files');
		await showRecentFiles(page);

		// All files: the old list, on request only, opens its files, and is off again for the next chat
		await showAllFiles(page);
		check(`${L}: All files lists the whole sandbox folder`, (await pressed()) && (await listed(['sandbox-old.md'])));
		await page.getByTestId('side-file').first().click();
		await page.getByTestId('artifact-viewer').waitFor({ timeout: 10000 });
		check(`${L}: a sandbox file opens from All files`, (await activeTab(page)) === 'file' && (await until(async () => (await page.getByTestId('artifact-viewer').textContent()).includes('old file from the shared sandbox'))));
		await go(`#/chat/${x}`);
		await openView(page, 'files');
		await showRecentFiles(page);
		check(`${L}: back in X the switch is off and X's file is listed`, !(await pressed()) && (await listed(['x-only.md'])));
		check(`${L}: and X's panel still has its file tab`, await until(async () => (await records())[x]?.tabs?.some((t) => t.path === `@chat/${x}/work/x-only.md`)));
		check(`${L}: no horizontal overflow at the end`, (await overflow()) <= 0);
	}

	const phone = await seed('phone390');

	await setViewport(app, page, 390, 844, 600);
	await go(`#/chat/${phone}`, true);
	check('390: no side panel and no horizontal overflow', (await page.getByTestId('side-panel').count()) === 0 && (await overflow()) <= 0);
} finally {
	await app.close();
	fs.rmSync(profile, { recursive: true, force: true });
}

console.log(`${results.filter(Boolean).length}/${results.length} checks passed (store data: ${path.basename(path.dirname(DATA))})`);
process.exit(results.every(Boolean) ? 0 : 1);
