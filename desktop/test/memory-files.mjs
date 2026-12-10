// The Memory "Files" screens in the REAL Electron app (memory v2 slice 7d), off-screen, against a THROWAWAY chat store (:8311) whose whole data folder
// (MARGIN_DATA_DIR) is a temp folder, and this worktree's UI build (the built page is copied with the store address rewritten: helpers/page.mjs).
// The live store (:8124), llama-server (:8123), ~/.margin and ~/Library/Application Support/Margin* are never touched.
//
// Seeded the way the app makes its data: the chat name through the store's own table route, and every work file through the folder guard, exactly as the
// page does for the model's write_file: ask POST /api/folderguard/check first, and only on "allow" write the file (what the tool does). So the versions
// are made by the store's real code. report.md is written 3 times, notes/todo.txt twice, solo.md once, gone.txt twice and then deleted, many.txt 52 times
// (51 saved versions: the oldest moved to archive/).
//
// STATE, not page text: every check reads data-testid / data-* and the files on disk. At 1440, 1024, 768 and 390: the chat page has the Files row; it opens
// the files page (6 files, the deleted one marked); a file opens its versions (Latest first, then Saved newest first, status a shape AND a word); a version
// opens its text, equal to the file on disk (v0001 = "draft 1", the latest = the file); a version past 50 is Archived and still whole; no horizontal overflow,
// the right nav, 44px targets on touch widths, nothing expands in place; and Back walks version, file, files, chat. The model's file tools can read an older
// version but a write into .versions is refused by the store.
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
const STORE = 'http://127.0.0.1:8311';
const UIPORT = 8312;
const UI = `http://127.0.0.1:${UIPORT}`;
const dist = pageFor(STORE);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'memory-files-'));
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const post = async (p, body) => (await fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
const wait = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };
const write = (rel, text) => { const p = path.join(tmp, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
const read = (rel) => fs.readFileSync(path.join(tmp, rel), 'utf8');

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
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8311', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--agent-url', 'http://127.0.0.1:8313', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore', env: { ...process.env, MARGIN_DATA_DIR: tmp } });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

// ---- the data ------------------------------------------------------------------------------------------------------------------
const CHAT = '5c1e0b7a-aaaa-bbbb-cccc-0123456789ab';
await post('/api/conversations/put', { docs: [{ id: CHAT, name: 'Report writer', lastModified: Date.now(), currNode: 'm-1' }] });
const folder = (await post('/api/chatfolder', { convId: CHAT })).path;
let callNo = 0;
// what the page does for the model's write_file: the store is asked first; the tool writes only on "allow"
const modelWrite = async (rel, text) => {
	const target = path.join(folder, rel);
	const answer = await post('/api/folderguard/check', { convId: CHAT, tool: 'write_file', args: { path: target, content: text }, folder, toolCallId: `call-${++callNo}` });
	if (answer.verdict === 'allow') { fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, text); }
	return answer;
};
for (const n of [1, 2, 3]) await modelWrite('report.md', `draft ${n}\n`);
for (const n of [1, 2]) await modelWrite('notes/todo.txt', `todo ${n}\n`);
await modelWrite('solo.md', 'only once\n');
for (const n of [1, 2]) await modelWrite('gone.txt', `gone ${n}\n`);
fs.unlinkSync(path.join(folder, 'gone.txt'));
for (const n of [1, 2]) await modelWrite('weird #1 ?%.txt', `weird ${n}\n`);
for (let n = 0; n < 52; n++) await modelWrite('many.txt', `many ${n}\n`);
const versionsDir = path.join(folder, '.versions');
const onDisk = (p) => fs.readFileSync(path.join(folder, p), 'utf8');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE, MARGIN_DATA_DIR: tmp } });
try {
	const state = {
		a: fs.readFileSync(path.join(versionsDir, 'report.md/v0001'), 'utf8') === 'draft 1\n' && fs.readFileSync(path.join(versionsDir, 'report.md/v0002'), 'utf8') === 'draft 2\n',
		b: fs.existsSync(path.join(versionsDir, 'many.txt/archive/v0001')) && !fs.existsSync(path.join(versionsDir, 'many.txt/v0001')),
		c: fs.readdirSync(path.join(versionsDir, 'many.txt')).filter((f) => /^v\d+$/.test(f)).length === 50
	};
	check('0: the store kept report.md v1 and v2 whole, and the 51st saved version of many.txt moved the first to archive/ (50 stay in place)', state.a && state.b && state.c);
	const into = await post('/api/folderguard/check', { convId: CHAT, tool: 'write_file', args: { path: path.join(versionsDir, 'report.md/v0001'), content: 'x' }, folder });
	const from = await post('/api/folderguard/check', { convId: CHAT, tool: 'read_file', args: { path: path.join(versionsDir, 'report.md/v0001') }, folder });
	check('0b: the model can read an older version but a write into .versions is refused, with the reason', into.verdict === 'blocked' && Boolean(into.reason) && from.verdict === 'allow' && fs.readFileSync(path.join(versionsDir, 'report.md/v0001'), 'utf8') === 'draft 1\n');

	const page = await app.firstWindow();
	const size = (width, height) => setViewport(app, page, width, height, 500);
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const hash = () => page.evaluate(() => location.hash);
	const go = async (h) => { await page.evaluate((x) => { location.hash = x; location.reload(); }, h); };
	const tall = (testid) => page.getByTestId(testid).first().evaluate((e) => e.getBoundingClientRect().height >= 43.5);
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });

	for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [390, 844]]) {
		await size(width, height);
		const at = `@${width}`;
		const touch = width <= 768;

		// ---- the chat page has one row that opens the files ----------------------------------------------------------------------------
		await go(`#/memory/chat/${CHAT}`);
		await page.getByTestId('memory-files-row').waitFor({ timeout: 30000 });
		check(`1${at}: the chat's page has ONE Files row that says how many files`, (await page.getByTestId('memory-files-row').count()) === 1 && (await page.getByTestId('memory-files-row').innerText()).includes('6 files'));
		check(`1b${at}: no horizontal overflow, the right nav is there`, (await noOverflow()) && navOk(await navKind(page), width));
		if (touch) check(`1c${at}: the row is at least 44px tall`, await tall('row-open'));
		await page.locator('[data-testid=memory-files-row] [data-testid=row-open]').click();
		await page.getByTestId('memory-file-row').first().waitFor({ timeout: 20000 });

		// ---- the files ----------------------------------------------------------------------------------------------------------------
		check(`2${at}: a row opened the files page`, (await hash()).endsWith(`/memory/chat/${CHAT}/files`));
		const names = await page.getByTestId('memory-file-row').evaluateAll((e) => e.map((x) => x.dataset.file).sort());
		check(`2b${at}: the 6 files the model made are rows (named from the chat folder: work/...), none of them the history folder`, names.join() === 'work/gone.txt,work/many.txt,work/notes/todo.txt,work/report.md,work/solo.md,work/weird #1 ?%.txt' && !names.some((n) => n.includes('.versions')));
		check(`2c${at}: the deleted file is marked deleted by a word, and the others are not`, (await page.locator('[data-file="work/gone.txt"]').innerText()).includes('Deleted') && (await page.locator('[data-file="work/report.md"]').getAttribute('data-present')) === 'true');
		check(`2d${at}: report.md says 3 versions, solo.md says only one`, (await page.locator('[data-file="work/report.md"]').innerText()).includes('3 versions') && (await page.locator('[data-file="work/solo.md"]').innerText()).includes('Only one version'));
		check(`2e${at}: nothing expands in place, no horizontal overflow`, (await page.locator('[data-testid=memory-files] [aria-expanded]').count()) === 0 && (await noOverflow()));
		if (touch) check(`2f${at}: a file row is at least 44px tall`, await tall('row-open'));

		// ---- one file ---------------------------------------------------------------------------------------------------------------
		await page.locator('[data-file="work/report.md"] [data-testid=row-open]').click();
		await page.getByTestId('memory-version-row').first().waitFor({ timeout: 20000 });
		const versions = await page.getByTestId('memory-version-row').evaluateAll((e) => e.map((x) => x.dataset.version));
		check(`3${at}: report.md shows Latest first, then the saved versions newest first (latest, 2, 1)`, versions.join() === 'latest,2,1');
		const chips = async (v) => page.locator(`[data-testid=memory-version-row][data-version="${v}"]`).evaluate((e) => ({ text: e.innerText, shape: e.querySelectorAll('svg').length }));
		const latestChip = await chips('latest'), savedChip = await chips('1');
		check(`3b${at}: the status is a word AND a shape (an icon beside the word), Latest and Saved differ`, latestChip.text.includes('Latest') && savedChip.text.includes('Saved') && latestChip.shape >= 2 && savedChip.shape >= 2);
		check(`3c${at}: no horizontal overflow, nothing expands`, (await noOverflow()) && (await page.locator('[data-testid=memory-file] [aria-expanded]').count()) === 0);
		if (touch) check(`3d${at}: a version row is at least 44px tall`, await tall('row-open'));

		// ---- one version ------------------------------------------------------------------------------------------------------------
		await page.locator('[data-version="1"] [data-testid=row-open]').click();
		await page.getByTestId('memory-version-text').waitFor({ timeout: 20000 });
		check(`4${at}: version 1 is the content the file held first, byte for byte (the file under .versions)`, (await page.getByTestId('memory-version-text').innerText()).trim() === 'draft 1' && fs.readFileSync(path.join(versionsDir, 'report.md/v0001'), 'utf8') === 'draft 1\n');
		check(`4b${at}: it is read only: no box, no Save`, (await page.locator('[data-testid=memory-version] textarea, [data-testid=memory-version] input').count()) === 0 && (await noOverflow()));
		await page.goBack();
		await page.getByTestId('memory-version-row').first().waitFor({ timeout: 20000 });
		await page.locator('[data-version="latest"] [data-testid=row-open]').click();
		await page.getByTestId('memory-version-text').waitFor({ timeout: 20000 });
		check(`4c${at}: the latest is the file as it is now`, (await page.getByTestId('memory-version-text').innerText()).trim() === onDisk('report.md').trim());

		// ---- a name with characters that are special in an address
		await go(`#/memory/chat/${CHAT}/files`);
		await page.getByTestId('memory-file-row').first().waitFor({ timeout: 20000 });
		await page.locator('[data-file="work/weird #1 ?%.txt"] [data-testid=row-open]').click();
		await page.getByTestId('memory-version-row').first().waitFor({ timeout: 20000 });
		await page.locator('[data-version="1"] [data-testid=row-open]').click();
		await page.getByTestId('memory-version-text').waitFor({ timeout: 20000 });
		check(`4d${at}: a file named with # ? % and spaces opens, and version 1 is what it held`, (await page.getByTestId('memory-version-text').innerText()).trim() === 'weird 1');

		// ---- a nested file, and a deleted one ---------------------------------------------------------------------------------------
		await go(`#/memory/chat/${CHAT}/file/work/notes/todo.txt`);
		await page.getByTestId('memory-version-row').first().waitFor({ timeout: 20000 });
		check(`5${at}: a file in a folder opens by its path: latest and version 1`, (await page.getByTestId('memory-version-row').evaluateAll((e) => e.map((x) => x.dataset.version))).join() === 'latest,1');
		await go(`#/memory/chat/${CHAT}/file/work/gone.txt`);
		await page.getByTestId('memory-file-deleted').waitFor({ timeout: 20000 });
		check(`5b${at}: a deleted file has no Latest row, says so, and its saved version is still there`, (await page.getByTestId('memory-version-row').count()) === 1 && (await page.getByTestId('memory-version-row').first().innerText()).includes('Version 1'));

		// ---- the 51st saved version is archived and still whole -----------------------------------------------------------------------
		await go(`#/memory/chat/${CHAT}/file/work/many.txt`);
		await page.getByTestId('memory-version-row').first().waitFor({ timeout: 20000 });
		check(`6${at}: many.txt shows its first page of rows (the latest and 50 saved)`, (await page.getByTestId('memory-version-row').count()) === 51);
		await page.getByTestId('memory-versions-load-more').click();
		const archivedRow = page.locator('[data-version="1"]');
		await archivedRow.waitFor({ timeout: 20000 });
		check(`6b${at}: version 1 is Archived (a word and a shape), the others are not`, (await archivedRow.getAttribute('data-archived')) === 'true' && (await archivedRow.innerText()).includes('Archived') && (await page.locator('[data-archived=true]').count()) === 1);
		await archivedRow.locator('[data-testid=row-open]').click();
		await page.getByTestId('memory-version-text').waitFor({ timeout: 20000 });
		check(`6c${at}: the archived version is whole: it is the first thing written`, (await page.getByTestId('memory-version-text').innerText()).trim() === 'many 0' && fs.readFileSync(path.join(versionsDir, 'many.txt/archive/v0001'), 'utf8') === 'many 0\n');

		// ---- Back walks one page at a time -------------------------------------------------------------------------------------------
		await go(`#/memory/chat/${CHAT}`);
		await page.getByTestId('memory-files-row').waitFor({ timeout: 20000 });
		await page.locator('[data-testid=memory-files-row] [data-testid=row-open]').click();
		await page.locator('[data-file="work/report.md"] [data-testid=row-open]').click();
		await page.locator('[data-version="2"] [data-testid=row-open]').click();
		await page.getByTestId('memory-version-text').waitFor({ timeout: 20000 });
		await page.goBack();
		await page.getByTestId('memory-version-row').first().waitFor({ timeout: 20000 });
		await page.goBack();
		await page.getByTestId('memory-file-row').first().waitFor({ timeout: 20000 });
		await page.goBack();
		await page.getByTestId('memory-files-row').waitFor({ timeout: 20000 });
		check(`7${at}: Back walked version, file, files, chat: each page in turn`, (await hash()).includes(`/memory/chat/${CHAT}`) && !(await hash()).includes('files'));
	}

	// ---- nothing was lost or changed on disk by looking ------------------------------------------------------------------------------
	check('8: looking changed nothing: the files and every version are as they were written', onDisk('report.md') === 'draft 3\n' && fs.readFileSync(path.join(versionsDir, 'report.md/v0002'), 'utf8') === 'draft 2\n' && onDisk('many.txt') === 'many 51\n');
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close().catch(() => {});
	store.kill();
	ui.close();
	fs.rmSync(profile, { recursive: true, force: true });
	fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
