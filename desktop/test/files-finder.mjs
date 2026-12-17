// Show in Finder (docs/plans/files-browser.md, C-421 slice 3): a REAL Electron app on a THROWAWAY stack (helpers/stack-scripted-sandbox.mjs: its own store, data folder and
// ports; never :8123 / :8124 / ~/.margin). Build the page first (cd ui/apps/chat && npm run build). Finder is replaced through app.evaluate, recording what it is told to reveal
// (nothing in the shipped app is a test hook); shell.openPath and shell.openExternal are recorded too and must stay empty: the app only REVEALS, it never opens.
// At 1440, 1024 and 768 it asserts STATE (what Finder was told, by data-testid, geometry): Show in Finder on a file row, on a folder row, on the path bar's folder and in the open
// file's header each reveal the expected path inside THIS chat's folder; a row with a hostile name reveals only itself, and `x.app` is revealed, never launched; a file deleted
// on disk says "That file is not there any more." and reveals nothing; the page cannot ask for an absolute path, a traversal or another window's bridge; a page that holds
// only the page token is refused by the store (403); the plain-browser build draws no button. At 390 (a phone has no side panel): a stated skip plus the no-overflow check.
import { electron, launchChromium } from './helpers/launch.mjs';
import { inApp, setViewport } from './helpers/window.mjs';
import { fetchPageToken } from './helpers/page-token.mjs';
import { openView } from './helpers/panel.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack-scripted-sandbox.mjs';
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
	await post('/api/conversations/put', { docs: [{ id: conv, name: `zz-finder-${label}`, lastModified: Date.now(), currNode: user.id }] });
	await post('/api/messages/put', { docs: [root, user] });

	return conv;
}

const folderOf = async (conv) => {
	const folder = (await (await fetch(`${STORE}/api/memory?conv=${conv}`)).json()).chatDir;

	fs.mkdirSync(folder, { recursive: true });

	return fs.realpathSync(folder);
};

async function make(conv, rel, data) {
	const target = path.join(await folderOf(conv), rel);

	fs.mkdirSync(path.dirname(target), { recursive: true });
	fs.writeFileSync(target, data);
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'] });
const page = await app.firstWindow();
const HOSTILE = "evil $(touch pwn) `x` ;&|<>' ..etc.md";

try {
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.waitForTimeout(3000);

	// Finder is told through `shell`; here it only records. Opening anything is recorded too, and must stay empty.
	const record = () => app.evaluate(({ shell }) => { global.__revealed = []; global.__opened = []; shell.showItemInFolder = (p) => global.__revealed.push(p); shell.openPath = async (p) => global.__opened.push(p); shell.openExternal = async (u) => global.__opened.push(u); });
	const revealed = () => app.evaluate(() => global.__revealed.slice());
	const opened = () => app.evaluate(() => global.__opened.slice());
	const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	const go = async (hash, reload = false) => {
		await page.evaluate(([h, r]) => { location.hash = h; if (r) location.reload(); }, [hash, reload]);
		await page.waitForTimeout(reload ? 3500 : 900);
	};
	const rows = () => page.locator('[data-testid=files-list] [data-testid=side-dir], [data-testid=files-list] [data-testid=side-file]').evaluateAll((els) => els.map((e) => e.getAttribute('data-rel')));
	const isRows = async (want, ms = 10000) => until(async () => JSON.stringify(await rows()) === JSON.stringify(want), ms);
	const openFiles = async () => {
		if (!(await page.getByTestId('side-panel').count())) await page.getByTestId('side-panel-toggle').click();
		await openView(page, 'files');
		await page.getByTestId('files-view-folders').waitFor({ timeout: 10000 });

		if ((await page.getByTestId('files-view-folders').getAttribute('aria-pressed')) !== 'true') await page.getByTestId('files-view-folders').click();
	};
	const button = (open) => page.locator(`[data-testid=reveal-button][data-open="${open}"]`);
	/** click it and wait for the main process to have answered (the count of recorded paths changes, or the line shows) */
	const press = async (open, expectNew) => {
		const before = (await revealed()).length;

		await button(open).click();

		return expectNew ? until(async () => (await revealed()).length === before + 1) : (await page.waitForTimeout(1200), (await revealed()).length === before);
	};
	const last = async () => (await revealed()).at(-1);

	// the bridge pairs a moment after the app starts
	await go('#/', true);
	await record();

	for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024]]) {
		const L = `${width}`;
		const touch = width <= 768;
		const x = await seed(`x${L}`);
		const home = await folderOf(x);
		const inside = (p) => p !== undefined && p.startsWith(home + path.sep);

		await make(x, 'work/report.md', '# report\n');
		await make(x, 'work/charts/a.png', PNG);
		await make(x, `work/${HOSTILE}`, 'x');
		await make(x, 'work/tool.app/Contents/run.sh', '#!/bin/sh\ntouch /tmp/should-never-run\n');
		await record();
		await setViewport(app, page, width, height, 600);
		await go(`#/chat/${x}`, true);
		await openFiles();
		check(`${L}: the root lists charts, tool.app, the hostile name and report.md`, await until(async () => (await rows()).length === 4));

		// ---- a file row
		const reportId = `@chat/${x}/work/report.md`;
		const onReport = await page.locator('[data-testid=side-file][data-rel="work/report.md"]').boundingBox();
		const btn = await button(reportId).boundingBox();

		check(`${L}: a file row has a Show in Finder button inside the row`, btn !== null && btn.x >= onReport.x && btn.x + btn.width <= onReport.x + onReport.width + 1 && Math.abs((btn.y + btn.height / 2) - (onReport.y + onReport.height / 2)) < 4);
		check(`${L}: the button is named for its row ("Show report.md in Finder")`, (await button(reportId).getAttribute('aria-label')) === 'Show report.md in Finder');

		if (touch) check(`${L}: the button is at least 44px square (${Math.round(btn.width)}x${Math.round(btn.height)})`, btn.width >= 43.5 && btn.height >= 43.5);
		else check(`${L}: at 1024 and up the button is shown on hover (hidden at rest)`, (await button(reportId).evaluate((e) => getComputedStyle(e).opacity)) === '0' && (await page.locator('[data-testid=side-file][data-rel="work/report.md"]').hover(), await until(async () => (await button(reportId).evaluate((e) => getComputedStyle(e).opacity)) === '1', 3000)));

		check(`${L}: Show in Finder on report.md tells Finder the file inside the chat's folder`, (await press(reportId, true)) && (await last()) === path.join(home, 'work/report.md'));

		// ---- a folder row
		check(`${L}: a folder row reveals the folder itself (selected in its parent)`, (await press(`@chat/${x}/work/charts`, true)) && (await last()) === path.join(home, 'work/charts'));

		// ---- hostile names reveal themselves only; an `.app` folder is revealed, never launched
		check(`${L}: the row named like a shell command reveals exactly that file, inside the chat's folder`, (await press(`@chat/${x}/work/${HOSTILE}`, true)) && (await last()) === path.join(home, 'work', HOSTILE) && inside(await last()));
		check(`${L}: tool.app (a folder Finder would launch) is only revealed`, (await press(`@chat/${x}/work/tool.app`, true)) && (await last()) === path.join(home, 'work/tool.app'));
		check(`${L}: nothing was opened or launched, and the command in the name did not run`, (await opened()).length === 0 && !fs.existsSync(path.join(home, 'work', 'pwn')) && !fs.existsSync('/tmp/should-never-run'));
		check(`${L}: no horizontal overflow with the buttons`, (await overflow()) <= 0);

		// ---- the path bar's folder, in a subfolder too
		const barId = `@chat/${x}/work`;
		const barButton = page.locator('[data-testid=files-path] [data-testid=reveal-button]');

		check(`${L}: the path bar names the folder on screen ("Show this chat's folder in Finder")`, (await barButton.getAttribute('aria-label')) === "Show this chat's folder in Finder" && (await barButton.getAttribute('data-open')) === barId);
		check(`${L}: the path bar reveals this chat's work folder`, (await press(barId, true)) && (await last()) === path.join(home, 'work'));
		await page.locator('[data-testid=side-dir][data-rel="work/charts"]').click();
		await isRows(['work/charts/a.png']);
		check(`${L}: in charts the path bar reveals charts`, (await barButton.getAttribute('data-open')) === `@chat/${x}/work/charts` && (await press(`@chat/${x}/work/charts`, true)) && (await last()) === path.join(home, 'work/charts'));

		if (touch) {
			const bar = await barButton.boundingBox();

			check(`${L}: the path bar's button is at least 44px square (${Math.round(bar.width)}x${Math.round(bar.height)})`, bar.width >= 43.5 && bar.height >= 43.5);
		}

		// ---- the open file's header
		await page.locator('[data-testid=side-file][data-rel="work/charts/a.png"]').click();
		await page.getByTestId('artifact-viewer').waitFor({ timeout: 10000 });
		const inViewer = page.locator('[data-testid=artifact-viewer] [data-testid=reveal-button]');

		check(`${L}: the open file has Show in Finder beside the other buttons`, (await inViewer.count()) === 1 && (await inViewer.getAttribute('data-open')) === `@chat/${x}/work/charts/a.png`);
		check(`${L}: the open file's button reveals that file`, (await press(`@chat/${x}/work/charts/a.png`, true)) && (await last()) === path.join(home, 'work/charts/a.png'));
		check(`${L}: no horizontal overflow in the open file`, (await overflow()) <= 0);

		// ---- the page cannot ask for more than a chat id and a relative path
		const before = (await revealed()).length;
		const asks = await page.evaluate(async ([chat]) => {
			const reveal = window.desktop.files.reveal;
			const out = [];

			for (const p of ['/etc/passwd', '../../../etc/passwd', 'work/../../x', 'work/./report.md', '~/x', 'work/\0x', 'rules.md', '.versions/x', '']) out.push(await reveal(chat, p));
			out.push(await reveal('../..', 'work/report.md'), await reveal(5, 'work/report.md'), await reveal(chat, 5));

			return out;
		}, [x]);

		check(`${L}: an absolute path, a traversal, a private name, a bad chat id or a non-string is refused, and Finder is told nothing`, asks.every((a) => a.ok === false && typeof a.error === 'string' && !a.error.includes('/')) && (await revealed()).length === before);

		// ---- another window (its own page, same preload) is not the chat page: the handler refuses it
		const other = await inApp(app, `
			const win = new BrowserWindow({ show: false, webPreferences: { preload: a[0] } });
			await win.loadURL('about:blank');
			const answer = await win.webContents.executeJavaScript('window.desktop && window.desktop.files ? window.desktop.files.reveal(' + JSON.stringify(a[1]) + ', "work/report.md") : "no bridge"');
			win.destroy();
			return answer;
		`, path.join(dir, 'preload.js'), x);

		check(`${L}: a window that is not the chat page is refused ("not allowed") and Finder is told nothing`, other?.ok === false && other.error === 'not allowed' && (await revealed()).length === before);

		// ---- the store: a page holding only the page token is refused; the desktop token is the app's own
		const pageOnly = await fetch(`${STORE}/api/artifacts/reveal`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-margin-ui': token }, body: JSON.stringify({ chat: x, path: 'work/report.md' }) });
		const none = await fetch(`${STORE}/api/artifacts/reveal`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat: x, path: 'work/report.md' }) });

		check(`${L}: the store answers 403 to the page token alone and to no token (${pageOnly.status}, ${none.status}), and gives no path`, pageOnly.status === 403 && none.status === 403 && !(await pageOnly.text()).includes(home));

		// ---- the file is gone: one line, nothing revealed, the list reads again
		await openView(page, 'files');
		await page.getByTestId('files-crumb').or(page.getByTestId('files-up')).first().click();
		check(`${L}: back at the root the report row is there`, await until(async () => (await page.locator('[data-testid=side-file][data-rel="work/report.md"]').count()) === 1));
		fs.rmSync(path.join(home, 'work/report.md'));
		check(`${L}: Show in Finder on a file deleted on disk tells Finder nothing`, await press(reportId, false));
		check(`${L}: and says "That file is not there any more."`, await until(async () => (await page.getByTestId('reveal-notice').textContent().catch(() => '')) === 'That file is not there any more.'));
		check(`${L}: the list reads again and the row is gone`, await until(async () => (await page.locator('[data-testid=side-file][data-rel="work/report.md"]').count()) === 0, 15000));
		check(`${L}: no horizontal overflow at the end`, (await overflow()) <= 0);
	}

	// ---- the plain-browser build: no bridge, no button
	const browser = await launchChromium();
	const chat = await seed('plain');

	try {
		await make(chat, 'work/report.md', '# plain\n');
		const view = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();

		await view.goto(`${UI}/#/chat/${chat}`);
		await view.waitForTimeout(3000);
		await view.getByTestId('side-panel-toggle').click().catch(() => {});
		await openView(view, 'files');
		await view.getByTestId('files-view-folders').waitFor({ timeout: 15000 });
		await view.locator('[data-testid=side-file][data-rel="work/report.md"]').waitFor({ timeout: 15000 });
		check('plain browser: the Files rows are there and no Show in Finder button is drawn', (await view.getByTestId('reveal-button').count()) === 0 && (await view.evaluate(() => window.desktop === undefined)));
	} finally {
		await browser.close();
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
