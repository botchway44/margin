// Settings > Connectors in the REAL app (build/Margin.app, made by scripts/make-app.sh) against the LIVE store on :8124, which
// already has a Google client. NON-DESTRUCTIVE: it never confirms Disconnect / Remove / Replace, never uploads a file and never
// connects a real account (shell.openExternal is hooked, so no browser opens; the one fake-code answer is rejected by Google).
// The page comes from THIS worktree's built UI (ui/apps/chat/dist), served here with everything else passed to llama-server on :8123,
// because the live llama-server serves the main checkout's older build. Needs: bash scripts/make-app.sh and (cd ui/apps/chat && npm run build).
// It restores any LlamaUi.sidePanel* (or other) pref the run changed.
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const dist = path.resolve(dir, '../ui/apps/chat/dist');
const SHOTS = process.env.SHOTS || path.join(os.homedir(), 'Documents/Github/HombaseApps/assets/screenshots/connectors');
const STORE = 'http://127.0.0.1:8124';
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };
fs.mkdirSync(SHOTS, { recursive: true });

const prefsBefore = (await (await fetch(`${STORE}/api/prefs`)).json()).items;
const client = await (await fetch(`${STORE}/api/google/client`)).json();
if (!client.configured) throw new Error('the live store has no Google client: nothing to test against');

// the page: this worktree's build, the rest to llama-server
const ui = http.createServer((req, res) => {
	const pathname = new URL(req.url, 'http://x').pathname;
	const file = path.join(dist, pathname === '/' ? 'index.html' : pathname);
	if (req.method === 'GET' && file.startsWith(dist) && fs.existsSync(file) && fs.statSync(file).isFile()) {
		res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
		return fs.createReadStream(file).pipe(res);
	}
	const up = http.request({ host: '127.0.0.1', port: 8123, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
	up.on('error', () => { res.writeHead(502).end(); });
	req.pipe(up);
});
await new Promise((resolve) => ui.listen(0, '127.0.0.1', resolve));
const UI = `http://127.0.0.1:${ui.address().port}`;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'build/Margin.app/Contents/MacOS/Margin'), args: [dir, `--user-data-dir=${profile}`], env: { ...process.env, LLAMA_UI_URL: UI } });
let page;
try {
	await app.evaluate(({ shell }) => { global.__opened = []; shell.openExternal = async (u) => { global.__opened.push(u); }; });
	// the live store lets only the :8123 page call it: this test's page has another port, so the answers from :8124 get the header here
	await app.evaluate(({ session }) => {
		session.defaultSession.webRequest.onHeadersReceived({ urls: ['http://127.0.0.1:8124/*'] }, (details, callback) => {
			const headers = { ...details.responseHeaders };
			for (const k of Object.keys(headers)) if (k.toLowerCase().startsWith('access-control-')) delete headers[k];
			headers['Access-Control-Allow-Origin'] = ['*'];
			headers['Access-Control-Allow-Headers'] = ['content-type'];
			headers['Access-Control-Allow-Methods'] = ['GET, POST, OPTIONS'];
			callback({ responseHeaders: headers });
		});
	});
	page = await app.firstWindow();
	const mainWin = (fn, ...args) => app.evaluate(({ BrowserWindow }, [src, a]) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith('http://127.0.0.1')); return new Function('w', 'a', src)(w, a); }, [fn, args]);
	const size = async (width, height) => {
		await mainWin('w.setMinimumSize(300, 300); w.setContentSize(a[0], a[1]);', width, height);
		await page.waitForTimeout(500);
		const inner = await page.evaluate(() => window.innerWidth);
		if (Math.abs(inner - width) > 2) throw new Error(`the window did not become ${width}px wide (innerWidth ${inner})`);
	};
	const opened = () => app.evaluate(() => global.__opened.slice());
	const overflow = (sel) => page.evaluate((s) => { const e = s ? document.querySelector(s) : document.documentElement; return e ? { scroll: e.scrollWidth, client: e.clientWidth } : null; }, sel);

	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });
	await size(1440, 900);
	await page.evaluate(() => { location.hash = '#/settings'; location.reload(); });
	await page.waitForTimeout(4000);
	await page.getByText('Connectors', { exact: true }).first().click();
	const tab = page.getByTestId('connectors-tab');
	await tab.waitFor({ timeout: 15000 });
	const row = page.getByTestId('google-client-row');
	await row.waitFor({ timeout: 15000 });

	// 1. rows
	const name = client.projectId || `client ...${client.clientIdTail}`;
	check('1: the Google client file row shows the project id', (await row.innerText()).includes(name) && (await row.innerText()).includes('Google client file'));
	check('1b: the Active section lists it, and there is a filter and an Add button', (await page.getByTestId('section-active').count()) === 1 && (await page.getByTestId('connectors-filter').count()) === 1 && (await page.getByTestId('connectors-add').count()) === 1);
	await page.screenshot({ path: path.join(SHOTS, 'rows-1440.png') });

	// 2. the ... menu of the client row
	await row.getByTestId('row-menu').click();
	check('2: the client row menu lists Replace file and Remove file', (await page.getByRole('menuitem', { name: 'Replace file' }).count()) === 1 && (await page.getByRole('menuitem', { name: 'Remove file' }).count()) === 1);
	await page.screenshot({ path: path.join(SHOTS, 'row-menu-1440.png') });
	await page.keyboard.press('Escape');
	await page.waitForTimeout(300);

	// filter
	await page.getByTestId('connectors-filter').fill('zzzz-no-match');
	check('2b: a filter with no match hides the rows', (await page.getByTestId('google-client-row').count()) === 0);
	await page.getByTestId('connectors-filter').fill('');

	// 3. Add > Connect a Google account
	await page.getByTestId('connectors-add').click();
	await page.getByRole('menuitem', { name: 'Connect a Google account' }).click();
	const dialog = page.getByTestId('google-connect-dialog');
	await dialog.waitFor({ timeout: 5000 });
	check('3: Add > Connect a Google account opens the dialog', await dialog.isVisible());
	const connect = page.getByTestId('google-connect');
	check('4: with nothing ticked Connect is off and says why', (await connect.isDisabled()) && (await page.getByTestId('google-blocker').innerText()).includes('Tick at least one permission'));
	await page.screenshot({ path: path.join(SHOTS, 'dialog-form-1440.png') });

	// 5. Connect with Gmail ticked. The sign-in goes to the person's default browser (shell.openExternal) and nowhere inside Margin
	const windowsNow = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
	const googleTabs = async () => JSON.stringify(await page.evaluate(() => window.desktop.browser.run('tabs'))).includes('accounts.google.com');
	const windowsBefore = await windowsNow();
	check('4c: before Connect the in-app browser has no Google tab', !(await googleTabs()));
	await page.getByTestId('google-permission-gmail').check();
	check('4b: ticking Gmail turns Connect on', await connect.isEnabled());
	await connect.click();
	await page.getByTestId('google-waiting').waitFor({ timeout: 2000 });
	check('5: the waiting state shows within 2 s', true);
	for (let i = 0; i < 40 && !(await opened()).length; i++) await page.waitForTimeout(250); // the first answer can wait for the pairing token (a few seconds)
	let seen = await opened();
	console.log('        opened after connect:', seen.length);
	const url = new URL(seen[0] ?? 'http://none/');
	check('5b: the browser was sent to Google (hooked, nothing really opened)', seen.length === 1 && seen[0].startsWith('https://accounts.google.com/o/oauth2/v2/auth'));
	check('5c: its redirect_uri is the loopback http://127.0.0.1:<port>/', /^http:\/\/127\.0\.0\.1:\d+\/$/.test(url.searchParams.get('redirect_uri') ?? ''));
	await page.getByTestId('google-open-again').waitFor({ state: 'visible' });
	for (let i = 0; i < 20 && (await page.getByTestId('google-open-again').isDisabled()); i++) await page.waitForTimeout(250); // the address arrives with the next one-second poll
	check('6: the waiting state has Open again, Copy link and Cancel (on, with the address known)', (await page.getByTestId('google-open-again').isEnabled()) && (await page.getByTestId('google-copy-link').isEnabled()) && (await page.getByTestId('google-cancel').isVisible()));
	check('5d: the in-app browser still has no Google tab, and Connect made no window (the address went only to shell.openExternal)', !(await googleTabs()) && (await windowsNow()) === windowsBefore);
	const frames = page.frames().map((f) => f.url()).concat(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().flatMap((w) => [w.webContents.getURL(), ...w.contentView.children.map((v) => v.webContents?.getURL() ?? '')])));
	check('5e: no frame, window or view of Margin shows accounts.google.com', !frames.some((u) => u.includes('accounts.google.com')));
	await page.screenshot({ path: path.join(SHOTS, 'dialog-waiting-1440.png') });
	await page.getByTestId('google-open-again').click();
	await page.waitForTimeout(500);
	seen = await opened();
	check('6b: Open the sign-in page again opens the same pending address, through shell.openExternal too', seen.length === 2 && seen[1] === seen[0] && !(await googleTabs()) && (await windowsNow()) === windowsBefore);
	await page.getByTestId('google-copy-link').click();
	await page.waitForTimeout(300);
	check('6c: Copy link answers "Copied"', (await page.getByTestId('google-copy-link').innerText()).includes('Copied'));

	// 7. Cancel, then a second Connect works
	await page.getByTestId('google-cancel').click();
	await connect.waitFor({ timeout: 5000 });
	check('7: Cancel returns to the permission state', await connect.isVisible());
	check('7b: the loopback of the first sign-in is closed', await fetch(url.searchParams.get('redirect_uri')).then(() => false, () => true));
	await connect.click();
	await page.getByTestId('google-waiting').waitFor({ timeout: 3000 });
	for (let i = 0; i < 40 && (await opened()).length < 3; i++) await page.waitForTimeout(250);
	seen = await opened();
	check('7c: a second Connect works (the lock was freed) and opens a new address', seen.length === 3 && seen[2] !== seen[0]);

	// 8. a fake code: Google refuses it
	const second = new URL(seen[2]);
	const answer = await fetch(`${second.searchParams.get('redirect_uri')}?code=fake&state=${second.searchParams.get('state')}`).then((r) => r.status);
	check('8: the loopback took the redirect', answer === 200);
	await page.getByTestId('google-failed').waitFor({ timeout: 30000 });
	check('8b: the dialog says Google did not accept the sign-in, with Try again', (await page.getByTestId('google-failed').innerText()).includes('Google did not accept the sign-in') && (await page.getByTestId('google-try-again').isVisible()));
	await page.screenshot({ path: path.join(SHOTS, 'dialog-failed-1440.png') });
	await page.getByTestId('google-try-again').click();
	await page.getByTestId('google-waiting').waitFor({ timeout: 3000 });
	check('8c: Try again starts a new sign-in', true);
	await page.getByTestId('google-cancel').click();
	await connect.waitFor({ timeout: 5000 });
	await page.keyboard.press('Escape');
	await dialog.waitFor({ state: 'hidden', timeout: 5000 });

	// 9. widths
	for (const width of [1440, 1024, 768, 390]) {
		await size(width, width === 390 ? 800 : 900);
		const doc = await overflow(null);
		const tabBox = await overflow('[data-testid=connectors-tab]');
		check(`9: ${width}px: no horizontal overflow (page ${doc.scroll}/${doc.client}, tab ${tabBox?.scroll}/${tabBox?.client})`, doc.scroll <= doc.client && Boolean(tabBox) && tabBox.scroll <= tabBox.client);
		await page.screenshot({ path: path.join(SHOTS, `rows-${width}.png`) });
		await page.getByTestId('connectors-add').click();
		await page.getByRole('menuitem', { name: 'Connect a Google account' }).click();
		await dialog.waitFor({ timeout: 5000 });
		await page.waitForTimeout(400);
		const box = await dialog.boundingBox();
		const dlg = await overflow('[data-testid=google-connect-dialog]');
		const doc2 = await overflow(null);
		check(`9b: ${width}px: the dialog fits (x ${Math.round(box.x)}..${Math.round(box.x + box.width)} of ${width}) and nothing overflows; dialog ${dlg.scroll}/${dlg.client}, page ${doc2.scroll}/${doc2.client})`, box.x >= 0 && box.x + box.width <= width + 1 && dlg.scroll <= dlg.client && doc2.scroll <= doc2.client);
		if (dlg.scroll > dlg.client) console.log('        wider than the dialog:', JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('[data-testid=google-connect-dialog], [data-testid=google-connect-dialog] *')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 0.5).map((e) => `${e.tagName}.${String(e.className).slice(0, 60)} right=${Math.round(e.getBoundingClientRect().right)}`))));
		await page.screenshot({ path: path.join(SHOTS, `dialog-${width}.png`) });
		await page.keyboard.press('Escape');
		await dialog.waitFor({ state: 'hidden', timeout: 5000 });
	}
} catch (error) {
	console.log('FAIL', error.message);
	results.push(false);
	await page?.screenshot({ path: path.join(SHOTS, 'failure.png') }).catch(() => {});
} finally {
	await app.close().catch(() => {});
	ui.close();
	// leave the owner's live prefs exactly as they were
	const after = (await (await fetch(`${STORE}/api/prefs`)).json()).items;
	const changed = Object.keys(prefsBefore).filter((k) => after[k] !== prefsBefore[k]);
	const added = Object.keys(after).filter((k) => !(k in prefsBefore));
	for (const key of changed) await fetch(`${STORE}/api/prefs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key, value: prefsBefore[key] }) });
	const final = (await (await fetch(`${STORE}/api/prefs`)).json()).items;
	console.log(`prefs: restored ${JSON.stringify(changed)}, added by this run ${JSON.stringify(added)}`);
	check('prefs: every key that existed before is back to its value', Object.keys(prefsBefore).every((k) => final[k] === prefsBefore[k]));
	fs.rmSync(profile, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length}/${results.length} checks passed`);
process.exit(results.every(Boolean) ? 0 : 1);
