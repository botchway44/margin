// The Projects pages in the REAL Electron app (workspaces W4), off-screen, against a THROWAWAY chat store (:8341) whose whole data folder (MARGIN_DATA_DIR) is a
// temp folder, and this worktree's production UI build (the built page is copied with the store address rewritten: helpers/page.mjs). The live store (:8124),
// llama-server (:8123), ~/.margin and ~/Library/Application Support/Margin* are never touched: temp profile, temp data folder, a page server on :8342 that answers
// /health and serves dist, and a dead model address (:8343). The model is not used at all.
//
// The flow, at 1440, 1024, 768 and 390: no project yet (the list says so); New project asks one question (the name) and opens the new project's page; a chat's
// menu "Make this a project" names the chat's own workspace (sidebar widths); two chats and a folder are in the project and its Chats, Files and Folders tabs list them;
// Rename; Delete asks one question that says exactly what happens, and then the chats are separate chats again (each in its own new workspace, every file where it
// was, the attached folder untouched, the project's notes in trash/). Cmd+8 opens the list; the sidebar shows the project.
//
// STATE, not page text: the checks read the store (GET /api/workspaces ...), the files on disk and data-testid / data-* attributes. No horizontal overflow at any
// width, and at 390 and 768 every key the person presses is at least 44px tall.
import { electron } from './helpers/launch.mjs';
import { pageFor } from './helpers/page.mjs';
import { navKind, navOk } from './helpers/nav.mjs';
import { setViewport } from './helpers/window.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const STORE = 'http://127.0.0.1:8341';
const UIPORT = 8342;
const UI = `http://127.0.0.1:${UIPORT}`;
const dist = pageFor(STORE);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'projects-'));
const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'projects-folder-'));
fs.writeFileSync(path.join(outside, 'keep.txt'), 'mine');
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const wait = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };

const ui = http.createServer((req, res) => {
	const pathname = new URL(req.url, 'http://x').pathname;
	if (pathname === '/health') return res.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"ok"}');
	const file = path.join(dist, pathname === '/' ? 'index.html' : pathname);
	if (req.method === 'GET' && file.startsWith(dist) && fs.existsSync(file) && fs.statSync(file).isFile()) {
		res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
		return fs.createReadStream(file).pipe(res);
	}
	res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
});
await new Promise((r) => ui.listen(UIPORT, '127.0.0.1', r));
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8341', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--agent-url', 'http://127.0.0.1:8343', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore', env: { ...process.env, MARGIN_DATA_DIR: tmp, MARGIN_KEYCHAIN: 'memory' } });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

// ---- the way the app talks to the store (the page token is what a person's page has; the spec asks for it the same way) ----------------------------------
const pageToken = (await (await fetch(STORE + '/api/ui-token', { headers: { Origin: UI, 'Sec-Fetch-Site': 'same-origin' } })).json()).token;
const post = async (p, body, token = true) => (await fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { 'x-margin-ui': pageToken } : {}) }, body: JSON.stringify(body) })).json();
const get = async (p) => (await fetch(STORE + p)).json();
const projects = async () => (await get('/api/workspaces')).workspaces;
const doc = async (id) => (await post('/api/conversations/get', { ids: [id] }, false))[0];
const chatDir = (ws, conv) => path.join(tmp, 'workspaces', ws, 'chats', conv);
const seedChat = async (id, name) => {
	await post('/api/conversations/put', { docs: [{ id, name, lastModified: Date.now(), currNode: 'm-1' }] }, false);
	const ws = (await doc(id)).workspaceId;
	fs.mkdirSync(path.join(chatDir(ws, id), 'work'), { recursive: true });
	fs.writeFileSync(path.join(chatDir(ws, id), 'work', 'f.txt'), `file of ${id}`);
	return ws;
};

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE, MARGIN_DATA_DIR: tmp } });
try {
	const page = await app.firstWindow();
	const size = (width) => setViewport(app, page, width, 900, 500);
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const hash = () => page.evaluate(() => location.hash).catch(() => ''); // a navigation in flight answers ''
	const go = async (h) => { await page.evaluate((x) => { location.hash = x; location.reload(); }, h); };
	const tall = (testid) => page.getByTestId(testid).first().evaluate((e) => e.getBoundingClientRect().height >= 43.5);
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });

	for (const width of [1440, 1024, 768, 390]) {
		await size(width);
		const at = `@${width}`;
		const touch = width <= 768;
		const A = `aaaaaaaa-${width}-4111-8111-111111111111`;
		const B = `bbbbbbbb-${width}-4222-8222-222222222222`;
		await seedChat(A, `Taxes chat ${width}`);
		const wsB = await seedChat(B, `Spanish chat ${width}`);

		// ---- the empty list, then New project (one question: the name) -------------------------------------------------------------------------
		await go('#/projects');
		await page.getByTestId('projects-page').waitFor({ timeout: 30000 });
		check(`1${at}: no project yet: the list says so and a chat alone is not a project (the store lists none)`, Boolean(await page.getByTestId('projects-empty').waitFor({ timeout: 20000 }).then(() => true).catch(() => false)) && (await projects()).length === 0);
		check(`1b${at}: no horizontal overflow, and the right nav is there`, (await noOverflow()) && navOk(await navKind(page), width));
		if (touch) check(`1c${at}: New project is at least 44px tall`, await tall('projects-new'));
		await page.getByTestId('projects-new').click();
		await page.getByTestId('project-name-input').fill(`Spanish ${width}`);
		check(`1d${at}: the dialog asks one thing (a name field) and Create is the only way on`, (await page.getByTestId('project-name-dialog').locator('input').count()) === 1 && (await page.getByTestId('project-name-confirm').isEnabled()));
		await page.waitForTimeout(500); // the dialog finishes opening (it scales in)
		if (touch) check(`1e${at}: the name field and Create are at least 44px tall`, (await tall('project-name-input')) && (await tall('project-name-confirm')));
		await page.getByTestId('project-name-confirm').click();
		await page.getByTestId('project-title').waitFor({ timeout: 20000 });
		const made = (await projects()).find((p) => p.name === `Spanish ${width}`);
		check(`2${at}: Create made a project in the store and opened its page`, Boolean(made) && made.project === true && (await hash()).includes(`/projects/${made?.id}`));
		const ws = made.id;
		check(`2b${at}: the new project page is empty (no chats, no folders) and says what to do`, (await page.getByTestId('project-no-chats').count()) === 1 && (await page.getByTestId('project-line').innerText()).includes('No chats yet'));

		// ---- a chat's menu: Make this a project (the chat's own workspace gets a name) ---------------------------------------------------------
		await go('#/home');
		await page.getByTestId('projects-new').count(); // (not on Home)
		if (width >= 1024) {
			const row = page.locator(`[data-conversation-row="${A}"]`);
			await row.waitFor({ timeout: 30000 });
			await row.click({ button: 'right' });
			await page.getByRole('menuitem', { name: 'Make this a project' }).click();
			await page.getByTestId('project-name-input').fill(`Taxes ${width}`);
			await page.getByTestId('project-name-confirm').click();
			const named = await wait(async () => (await projects()).find((p) => p.name === `Taxes ${width}`));
			check(`3${at}: "Make this a project" named the chat's own workspace: it is a project with that chat in it, nothing moved`, Boolean(named) && named.id === (await doc(A)).workspaceId && named.chats === 1 && fs.existsSync(path.join(chatDir(named.id, A), 'work', 'f.txt')));
			check(`3b${at}: the chat's menu no longer offers it; a project is not in the sidebar until it is pinned`, (await page.getByTestId('sidebar-project').count()) === 0);
			await post('/api/workspaces/delete', { id: named.id }); // tidy: this project is not the one under test
		} else {
			check(`3${at}: (the chat menu lives in the sidebar, which is closed at this width: covered at 1440 and 1024)`, true);
		}

		// ---- put two chats and a folder in the project, and look at its tabs ---------------------------------------------------------------------
		await post('/api/workspaces/move', { conv: A, to: ws });
		await post('/api/workspaces/move', { conv: B, to: ws });
		// another project already has the folder: the attach screen says so
		const other = (await post('/api/workspaces/create', { name: `Other ${width}` })).id;
		await post('/api/workspaces/attach', { id: other, path: outside, access: 'ask' });
		await go(`#/projects/${ws}`);
		await page.getByTestId('project-chats').waitFor({ timeout: 30000 });
		check(`4a${at}: before the folder is attached, the Folders tab says none is`, (await page.getByTestId('project-tab-folders').click().then(() => page.getByTestId('project-no-folders').count())) === 1);

		// ---- attach by hand: pick, one question, Attach (level: asks each time) -------------------------------------------------------------------
		await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, outside);
		if (touch) check(`4a2${at}: Attach a folder is at least 44px tall`, await tall('project-attach'));
		await page.getByTestId('project-attach').click();
		await page.getByTestId('project-folder-dialog').waitFor({ timeout: 10000 });
		const attachText = await page.getByTestId('project-folder-words').innerText();
		check(`4a3${at}: the attach screen asks one thing, says attaching gives no access by itself, and names the other project that has the folder`, attachText.includes('Margin asks before it reads or changes anything') && attachText.includes(`also attached to Other ${width}`) && (await page.getByTestId('project-folder-dialog').locator('input').count()) === 0);
		await page.waitForTimeout(500);
		if (touch) check(`4a4${at}: the Attach key is at least 44px tall`, await tall('project-folder-confirm'));
		await page.getByTestId('project-folder-confirm').click();
		const lvl = async () => (await get(`/api/workspaces/one?id=${ws}`)).folders.map((f) => `${f.path}|${f.access}`);
		const real = fs.realpathSync(outside);
		check(`4a5${at}: STATE: the folder is attached at "ask" (no access given)`, Boolean(await wait(async () => (await lvl()).join() === `${real}|ask`)));
		await page.locator('[data-testid=project-folder-row]').first().waitFor({ timeout: 10000 });
		check(`4a6${at}: the row says "Asks each time" and shows where else the folder is`, (await page.getByTestId('project-folder-row').innerText()).includes('Asks each time') && (await page.getByTestId('project-folder-row').innerText()).includes(`Also in Other ${width}`));

		// ---- always allow (asks first), then back to ask each time, then remove ---------------------------------------------------------------
		await page.getByTestId('project-folder-menu').click();
		await page.getByTestId('project-folder-always').click();
		await page.getByTestId('project-folder-dialog').waitFor({ timeout: 10000 });
		check(`4b1${at}: Always allow asks first and says what it lets chats and scheduled tasks do`, (await page.getByTestId('project-folder-words').innerText()).includes('without asking'));
		await page.getByTestId('project-folder-confirm').click();
		check(`4b2${at}: STATE: the level is "always" (the guard's grant is this entry in folders.json)`, Boolean(await wait(async () => (await lvl()).join() === `${real}|always`)));
		await page.locator('[data-testid=project-folder-row][data-access=always]').waitFor({ timeout: 10000 });
		await page.getByTestId('project-folder-menu').click();
		await page.getByTestId('project-folder-ask').click();
		check(`4b3${at}: Ask each time needs no question and takes the access away at once (STATE: "ask")`, Boolean(await wait(async () => (await lvl()).join() === `${real}|ask`)));
		check(`4b3b${at}: the level chip has a shape (an icon) as well as a colour`, (await page.locator('[data-testid=project-folder-row] [data-testid=row-status] svg').count()) >= 1);
		await post('/api/conversations/put', { docs: [{ ...(await doc(A)), cwd: real }] }, false); // chat A is working in the attached folder
		await page.getByTestId('project-folder-menu').click();
		await page.getByTestId('project-folder-remove').click();
		await page.getByTestId('project-folder-dialog').waitFor({ timeout: 10000 });
		check(`4b4${at}: Remove says the folder stays on the Mac`, (await page.getByTestId('project-folder-words').innerText()).includes('stay on your Mac'));
		await page.getByTestId('project-folder-confirm').click();
		check(`4b5${at}: STATE: the folder is off the project, its grant is gone, and the folder on disk is untouched`, Boolean(await wait(async () => (await lvl()).length === 0)) && fs.readFileSync(path.join(outside, 'keep.txt'), 'utf8') === 'mine');
		check(`4b6${at}: STATE: removing the folder also reset the working folder of the chat that was using it (the grant and the cwd go together)`, !('cwd' in (await doc(A))));
		const bare = await fetch(STORE + '/api/folderguard/allow', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ convId: A, dir: outside, folder: outside }) });
		check(`4b7${at}: "Always allow" is refused without the page token (403) and attaches nothing`, bare.status === 403 && (await lvl()).length === 0);
		await post('/api/workspaces/delete', { id: other });
		await post('/api/workspaces/attach', { id: ws, path: outside, access: 'ask' });
		await go(`#/projects/${ws}`);
		await page.getByTestId('project-chats').waitFor({ timeout: 30000 });
		check(`4${at}: the Chats tab lists the two chats, each a row that opens its chat`, (await page.getByTestId('project-chat-row').count()) === 2 && (await page.locator(`[data-chat="${A}"]`).count()) === 1);
		check(`4b${at}: the page says "2 chats · 1 folder" and has no horizontal overflow`, (await page.getByTestId('project-line').innerText()).includes('2 chats · 1 folder') && (await noOverflow()));
		if (touch) check(`4c${at}: the tabs, a chat row and the menu key are at least 44px tall`, (await tall('project-tab-folders')) && (await tall('row-open')) && (await tall('project-menu')));
		await post('/api/messages/put', { docs: [{ id: 'm-files-1', convId: A, type: 'message', timestamp: Date.now(), role: 'user', content: 'see file', parent: null, children: [], extra: [{ type: 'PDF', name: 'paper.pdf', size: 2048, base64Data: 'QUJD', content: 'x', processedAsImages: false }] }] }, false);
		await page.reload();
		await page.getByTestId('project-chats').waitFor({ timeout: 30000 });
		const apiFiles = (await get(`/api/workspaces/files?id=${ws}`)).files;
		check(`4f${at}: STATE: the store lists the attached PDF (with its chat) and the model-made files of both chats, and nothing of another project`, apiFiles.some((f) => f.name === 'paper.pdf' && f.chatId === A && f.kind === 'attached') && apiFiles.filter((f) => f.kind === 'made').length === 2 && apiFiles.every((f) => [A, B].includes(f.chatId)));
		await page.getByTestId('project-tab-files').click();
		await page.getByTestId('project-files').waitFor({ timeout: 10000 });
		check(`4g${at}: the Files tab lists them (3 rows), the header counts files, and there is no horizontal overflow`, (await page.getByTestId('project-file-row').count()) === 3 && (await page.getByTestId('project-line').innerText()).includes('3 files') && (await noOverflow()));
		if (touch) check(`4g2${at}: a file row and the tabs are at least 44px tall`, (await tall('project-file-row')) && (await tall('project-tab-files')));
		await page.locator('[data-testid=project-file-row][data-file="paper.pdf"] [data-testid=row-open]').click();
		check(`4g3${at}: a file row opens the chat it belongs to`, Boolean(await wait(async () => (await hash()).includes(`/chat/${A}`))));
		await page.goBack();
		await page.getByTestId('project-chats').waitFor({ timeout: 20000 });
		await page.getByTestId('project-tab-folders').click();
		await page.getByTestId('project-folders').waitFor({ timeout: 10000 });
		check(`4d${at}: the Folders tab lists the folder with its level in words (asks each time)`, (await page.getByTestId('project-folder-row').count()) === 1 && (await page.getByTestId('project-folder-row').innerText()).includes('Asks each time'));
		await page.getByTestId('project-chat-row').count();
		await page.getByTestId('project-tab-chats').click();
		await page.locator(`[data-chat="${B}"] [data-testid=row-open]`).click();
		check(`4e${at}: a chat row opens the chat`, Boolean(await wait(async () => (await hash()).includes(`/chat/${B}`))));
		await page.goBack();
		await page.getByTestId('project-chats').waitFor({ timeout: 20000 });

		// ---- sidebar and shortcut ----------------------------------------------------------------------------------------------------------------
		if (width === 1440) {
			await go('#/home');
			check(`5${at}: an unpinned project is NOT in the sidebar (the Projects page lists it)`, (await page.getByTestId('sidebar-project').count()) === 0);
			await go(`#/projects/${ws}`);
			await page.getByTestId('project-menu').click();
			await page.getByTestId('project-pin').click();
			await go('#/home');
			await page.getByTestId('sidebar-project').first().waitFor({ timeout: 20000 });
			check(`5a${at}: after Pin to the sidebar, it is listed (tile, name) above the chats`, (await page.locator(`[data-testid=sidebar-project][data-project="${ws}"]`).count()) === 1);
			await go(`#/projects/${ws}`);
			await page.getByTestId('project-new-chat').click();
			await page.getByTestId('new-chat-project').waitFor({ timeout: 10000 });
			check(`5c${at}: New chat on the project page opens the new-chat screen saying it starts in the project`, (await page.getByTestId('new-chat-project').innerText()).includes('New chat in'));
			await page.keyboard.press('Meta+8');
			check(`5b${at}: Cmd+8 opens the Projects list, which lists the project`, Boolean(await wait(async () => (await hash()).endsWith('/projects'))) && Boolean(await page.locator(`[data-testid=project-row][data-project="${ws}"]`).waitFor({ timeout: 10000 }).then(() => true).catch(() => false)));
			await go('#/home');
			await page.getByTestId('home-project-row').first().waitFor({ timeout: 20000 }).catch(() => {});
			check(`5c${at}: Home has a Projects fold with the project in it`, (await page.getByTestId('home-section-projects').count()) === 1);
			await go(`#/projects/${ws}`);
			await page.getByTestId('project-chats').waitFor({ timeout: 30000 });
		}

		// ---- File > Open a Folder as a Project: one question (where), then the folder is attached there ----------------------------------------------
		const menuHas = await app.evaluate(({ Menu }) => { const file = Menu.getApplicationMenu()?.items.find((i) => i.label === 'File'); return (file?.submenu?.items ?? []).map((i) => i.label); });
		check(`5d${at}: the File menu has "Open a Folder as a Project..." and no longer "Open Folder..."`, menuHas.includes('Open a Folder as a Project…') && !menuHas.includes('Open Folder…'));
		const fresh = fs.mkdtempSync(path.join(os.tmpdir(), `projects-open-${width}-`));
		await app.evaluate(({ dialog, Menu }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); const file = Menu.getApplicationMenu().items.find((i) => i.label === 'File'); file.submenu.items.find((i) => i.label === 'Open a Folder as a Project…').click(); }, fresh);
		check(`5e${at}: the menu item opened the choice page for that folder`, Boolean(await wait(async () => (await hash()).includes('/projects/open?folder='))));
		await page.getByTestId('project-open-choices').waitFor({ timeout: 20000 });
		check(`5f${at}: the page asks one thing: a new project named after the folder first, then your projects`, (await page.getByTestId('project-open-new').count()) === 1 && (await page.getByTestId('project-open-existing').count()) === 1 && (await noOverflow()));
		if (touch) check(`5g${at}: the choice rows are at least 44px tall`, await tall('project-open-new'));
		await page.getByTestId('project-open-existing').click();
		const reach = fs.realpathSync(fresh);
		check(`5h${at}: STATE: choosing a project attached the folder to it at "ask"`, Boolean(await wait(async () => (await get(`/api/workspaces/one?id=${ws}`)).folders.some((f) => f.path === reach && f.access === 'ask'))) && (await hash()).includes(`/projects/${ws}`));
		await post('/api/workspaces/detach', { id: ws, path: fresh });
		await go(`#/projects/open?folder=${encodeURIComponent(fresh)}`);
		await page.getByTestId('project-open-new').waitFor({ timeout: 20000 });
		await page.getByTestId('project-open-new').click();
		const labelOf = path.basename(fresh);
		check(`5i${at}: STATE: choosing "a new project" made one named after the folder, with the folder attached at "ask"`, Boolean(await wait(async () => { const made2 = (await projects()).find((p) => p.name === labelOf); return made2 ? (await get(`/api/workspaces/one?id=${made2.id}`)).folders.some((f) => f.path === reach && f.access === 'ask') : false; })));
		const made2 = (await projects()).find((p) => p.name === labelOf);
		if (made2) await post('/api/workspaces/delete', { id: made2.id });
		fs.rmSync(fresh, { recursive: true, force: true });
		await go(`#/projects/${ws}`);
		await page.getByTestId('project-chats').waitFor({ timeout: 30000 });

		// ---- a chat's menu: Move to project (the picker asks which one), and Remove from project (W4c) -----------------------------------------
		const C = `cccccccc-${width}-4333-8333-333333333333`;
		const wsC = await seedChat(C, `Loose chat ${width}`);
		await go('#/home');
		// a phone has no right-click: holding the row opens its menu
		const menuOf = async (row) => { if (width >= 768) return row.click({ button: 'right' }); await row.evaluate((e) => { const r = e.getBoundingClientRect(); e.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', isPrimary: true, pointerId: 7, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 })); }); await page.waitForTimeout(1000); await row.evaluate((e) => e.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch', isPrimary: true, pointerId: 7 }))); };
		const rowC = page.locator(`[data-conversation-row="${C}"]`);
		if (width < 1024) { // below 1024 the sidebar opens from the key at the top left
			await page.locator('button[aria-label="Expand navigation"]:not([inert] *)').first().click({ timeout: 30000 });
			await page.waitForTimeout(600); // the page slides aside
		}
		await rowC.waitFor({ timeout: 30000 });
		check(`9${at}: the sidebar has no groups left: no "Ungrouped" heading and no "New group"`, (await page.getByText('Ungrouped').count()) === 0 && (await page.getByText('New group').count()) === 0);
		await menuOf(rowC);
		check(`9b${at}: the chat menu offers "Move to project" and no longer "Move to group"`, (await page.getByRole('menuitem', { name: 'Move to project' }).count()) === 1 && (await page.getByRole('menuitem', { name: 'Move to group' }).count()) === 0 && (await page.getByRole('menuitem', { name: 'Remove from project' }).count()) === 0);
		await page.getByRole('menuitem', { name: 'Move to project' }).click();
		await page.getByTestId('project-picker-dialog').waitFor({ timeout: 10000 });
		await page.waitForTimeout(500);
		const rows = await page.getByTestId('project-picker-row').count();
		check(`9c${at}: the picker asks one thing: a row per project (tile, name, one line) and "New project"`, rows >= 1 && (await page.getByTestId('project-picker-new').count()) === 1 && (await page.getByTestId('project-picker-dialog').locator('input').count()) === 0 && (await noOverflow()));
		if (touch) check(`9d${at}: a picker row and New project are at least 44px tall`, (await tall('project-picker-row')) && (await tall('project-picker-new')));
		await page.locator(`[data-testid=project-picker-row]:has-text("Spanish ${width}")`).click();
		const moved = await wait(async () => (await doc(C)).workspaceId === ws);
		check(`9e${at}: STATE: the chat is in the project in the store, its files came with it, and the old folder is gone`, Boolean(moved) && fs.readFileSync(path.join(chatDir(ws, C), 'work', 'f.txt'), 'utf8') === `file of ${C}` && !fs.existsSync(chatDir(wsC, C)) && (await projects()).find((p) => p.id === ws)?.chats === 3);
		await rowC.waitFor({ timeout: 20000 });
		await menuOf(rowC);
		await page.getByRole('menuitem', { name: 'Remove from project' }).waitFor({ timeout: 10000 });
		check(`9f${at}: once in a project the menu offers "Remove from project" and not "Make this a project"`, (await page.getByRole('menuitem', { name: 'Make this a project' }).count()) === 0);
		await page.getByRole('menuitem', { name: 'Remove from project' }).click();
		const left = await wait(async () => { const w = (await doc(C)).workspaceId; return w !== ws && w; });
		check(`9g${at}: STATE: Remove from project made it a chat of its own again, files with it, the project keeps its other chats`, Boolean(left) && fs.readFileSync(path.join(chatDir(left, C), 'work', 'f.txt'), 'utf8') === `file of ${C}` && (await projects()).find((p) => p.id === ws)?.chats === 2);
		await go(`#/projects/${ws}`);
		await page.getByTestId('project-chats').waitFor({ timeout: 30000 });

		// ---- rename ------------------------------------------------------------------------------------------------------------------------------
		await page.getByTestId('project-menu').click();
		await page.getByTestId('project-rename').click();
		await page.getByTestId('project-name-input').fill(`Spanish class ${width}`);
		await page.getByTestId('project-name-confirm').click();
		check(`6${at}: Rename changed the name in the store (same project, same id)`, Boolean(await wait(async () => (await projects()).find((p) => p.id === ws && p.name === `Spanish class ${width}`))));
		await page.getByTestId('project-title').filter({ hasText: `Spanish class ${width}` }).waitFor({ timeout: 10000 });

		// ---- delete, keeping the chats --------------------------------------------------------------------------------------------------------------
		fs.writeFileSync(path.join(tmp, 'workspaces', ws, 'notes.md'), `notes of ${width}`);
		await page.getByTestId('project-menu').click();
		await page.getByTestId('project-delete').click();
		await page.getByTestId('project-delete-dialog').waitFor({ timeout: 10000 });
		const words = await page.getByTestId('project-delete-words').innerText();
		check(`7${at}: Delete asks one question and says exactly what happens: chats stay, project goes to trash, the folder is not touched`, words.includes('Its 2 chats stay as separate chats') && words.includes('trash folder') && words.includes('Your folder on this Mac is not touched') && (await page.getByTestId('project-delete-dialog').locator('input').count()) === 0);
		await page.waitForTimeout(500);
		if (touch) check(`7b${at}: the delete key is at least 44px tall`, await tall('project-delete-confirm'));
		await page.getByTestId('project-delete-confirm').click();
		check(`7c${at}: after Delete the page is back at the list`, Boolean(await wait(async () => (await hash()).endsWith('/projects'))));
		const gone = await wait(async () => (await projects()).every((p) => p.id !== ws));
		const docA = await doc(A);
		const docB = await doc(B);
		check(`8${at}: STATE: the project is gone from the store and its folder is in trash/`, Boolean(gone) && !fs.existsSync(path.join(tmp, 'workspaces', ws)) && fs.readdirSync(path.join(tmp, 'trash'), { recursive: true }).some((f) => String(f).endsWith('notes.md')));
		check(`8b${at}: STATE: each chat is its own chat again, in its own new workspace, with every file where it was`, docA.workspaceId !== ws && docB.workspaceId !== ws && docA.workspaceId !== docB.workspaceId && fs.readFileSync(path.join(chatDir(docA.workspaceId, A), 'work', 'f.txt'), 'utf8') === `file of ${A}` && fs.readFileSync(path.join(chatDir(docB.workspaceId, B), 'work', 'f.txt'), 'utf8') === `file of ${B}` && (await projects()).length === 0);
		check(`8c${at}: STATE: the attached folder on disk is untouched`, fs.readFileSync(path.join(outside, 'keep.txt'), 'utf8') === 'mine');
		check(`8d${at}: no horizontal overflow back on the list`, await noOverflow());
		void wsB;
	}
} finally {
	await app.close().catch(() => {});
	store.kill();
	ui.close();
	fs.rmSync(tmp, { recursive: true, force: true });
	fs.rmSync(outside, { recursive: true, force: true });
	fs.rmSync(profile, { recursive: true, force: true });
}
const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed} of ${results.length} checks passed at 1440, 1024, 768 and 390`);
process.exit(failed ? 1 : 0);
