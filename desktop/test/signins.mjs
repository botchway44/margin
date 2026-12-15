// Browser sign-ins page (/signins), in the REAL Electron app, against a THROWAWAY chat store (:8205), a THROWAWAY browser profile (temp
// --user-data-dir) and this worktree's UI build, built with the throwaway store baked in:
// Cookies are set on three fake sites in the profile's browser partition; no network. The live store (:8124), llama-server (:8123) and
// ~/Library/Application Support/Margin* are never touched.
// At 1440, 1024, 768 and 390 wide: the page lists the sites, no horizontal overflow, the right nav (rail at >= 768, menu key below), 44px
// touch targets at <= 768; the Google row carries the full-login note; the Browser tab's key shows the count (named, no text; in More in a narrow panel) and opens the page; a phone's
// Settings has the row; sign out of one site and of everything (each behind a confirm) work against the temp profile.
import { electron } from './helpers/launch.mjs';
import { pageFor } from './helpers/page.mjs';
import { setViewport } from './helpers/window.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const dist = pageFor('http://127.0.0.1:8205');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'signins-'));
const STORE = 'http://127.0.0.1:8205';
const UIPORT = 8206;
const UI = `http://127.0.0.1:${UIPORT}`;
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const post = async (p, body) => (await fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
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
const prefsFile = path.join(tmp, 'prefs.json');
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8205', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--prefs-file', prefsFile, '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:8207', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore' });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));


const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
try {
	const page = await app.firstWindow();
	const size = async (width, height) => { await setViewport(app, page, width, height, 500); };
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });
	const later = Math.floor(Date.now() / 1000) + 86400;
	await app.evaluate(async ({ session }, expires) => {
		const s = session.fromPartition('persist:agent-browser');
		await s.cookies.set({ url: 'https://www.alpha-test.example/', name: 'SECRETNAME', value: 'SECRETVALUE', expirationDate: expires });
		await s.cookies.set({ url: 'https://mail.alpha-test.example/', name: 'n2', value: 'v2', domain: '.alpha-test.example', expirationDate: expires });
		await s.cookies.set({ url: 'https://beta-test.example/', name: 'n3', value: 'v3', expirationDate: expires });
		await s.cookies.set({ url: 'https://accounts.google.com/', name: 'g1', value: 'v4', domain: '.google.com', expirationDate: expires });
	}, later);
	const run = (action, args = {}) => page.evaluate(([a, g]) => window.desktop.browser.run(a, g), [action, args]);
	const sites = async () => (await run('logins')).sites.map((s) => s.site).sort();
	const hash = () => page.evaluate(() => location.hash.split('?')[0]);
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const settle = () => page.waitForTimeout(700);
	const shot = (name, clip) => process.env.SHOT && page.screenshot({ path: `${process.env.SHOT}-${name}.png`, ...(clip ? { clip } : {}) });
	const goTo = async (h) => { await page.evaluate((x) => { location.hash = x; }, h); await settle(); };
	check('0: the profile starts with the three fake sites', (await sites()).join() === 'alpha-test.example,beta-test.example,google.com');
	await page.waitForLoadState('load');
	await page.emulateMedia({ colorScheme: 'dark' });
	await page.waitForTimeout(800);
	await page.getByTestId('titlebar').waitFor({ timeout: 30000 });

	let first = true;
	for (const [w, h] of [[1440, 900], [1024, 800], [768, 900], [390, 800]]) {
		await size(w, h);
		const touch = w <= 768;
		await goTo('#/home');

		// the Browser tab's key shows the count (named, no text; in More in a narrow panel) and opens the page (desktop and tablet have the side panel; on a phone it is reached from Settings)
		if (w >= 768) {
			if (await page.getByTestId('side-panel-toggle').count()) await page.getByTestId('side-panel-toggle').first().click();
			const panel = page.getByTestId('side-panel');
			await panel.getByRole('tab', { name: 'Browser' }).click();
			const n = (await sites()).length;
			await panel.getByTestId('live-more').waitFor({ timeout: 20000 });
			// the key with its count sits in the bar; in a panel under 360 px it moves into More (docs/plans/browser-top-bar.md), and there it is a labelled row
			const inBar = (await panel.getByTestId('signins-link').count()) > 0;
			const link = inBar ? panel.getByTestId('signins-link') : panel.getByTestId('live-more-signins');
			if (!inBar) { await panel.getByTestId('live-more').click(); await link.waitFor({ timeout: 5000 }); }
			const label = n > 0 ? `Signed-in sites (${n})` : 'Signed-in sites';
			if (inBar) {
				await page.waitForFunction((k) => document.querySelector('[data-testid=signins-link]')?.getAttribute('aria-label') === k, label, { timeout: 20000 }).catch(() => {});
				check(`@${w}: the key in the bar shows the count (${(await panel.getByTestId('signins-count').textContent().catch(() => ''))?.trim()}), is named "${label}" and has no "Signed-in sites" text`, (n === 0 || (await panel.getByTestId('signins-count').textContent())?.trim() === String(n)) && (await link.getAttribute('aria-label')) === label && !/Signed-in sites/.test(await link.textContent()));
			} else {
				check(`@${w}: the key moved into More, named "${label}"`, (await link.textContent()).trim() === label);
			}
			if (touch) { const b = await link.boundingBox(); check(`@${w}: the key is >= 44px tall (${Math.round(b.height)})`, b.height >= 43.5); }
			await shot(`panel-${w}`);
			await link.click(); await settle();
			check(`@${w}: the key opens /signins (${await hash()})`, (await hash()) === '#/signins');
			await page.getByRole('button', { name: 'Close the side panel' }).click().catch(() => {});
			await settle();
		} else {
			await goTo('#/settings');
			const row = page.getByTestId('settings-signins-row');
			await row.waitFor({ timeout: 20000 });
			const b = await row.boundingBox();
			check(`@${w}: Settings has a Browser sign-ins row, >= 44px tall (${Math.round(b.height)})`, b.height >= 43.5);
			await row.click(); await settle();
			check(`@${w}: the Settings row opens /signins (${await hash()})`, (await hash()) === '#/signins');
		}

		await goTo('#/signins');
		await page.getByTestId('signins-list').waitFor({ timeout: 20000 });
		check(`@${w}: the title is Browser sign-ins`, (await page.locator('h1').first().textContent()) === 'Browser sign-ins');
		check(`@${w}: no horizontal overflow`, await noOverflow());
		// nav: the rail (the sidebar) at >= 768, the menu key below
		const navOk = w >= 768 ? await page.locator('aside').first().isVisible() : (await page.getByRole('button', { name: 'Expand navigation' }).count()) > 0;
		check(`@${w}: the right nav is present (${w >= 768 ? 'rail' : 'menu key'})`, navOk);
		const rows = page.getByTestId('browser-login');
		check(`@${w}: one row per site with a Sign out on each (${await rows.count()})`, (await rows.count()) === (await sites()).length && (await page.getByTestId('row-signout').count()) === (await rows.count()));
		check(`@${w}: Google's row carries the full-login note, no "connector above"`, /fully signed in here/.test(await page.getByTestId('signins-full-login').textContent()) && !/above/.test(await page.getByTestId('signins-full-login').textContent()));
		check(`@${w}: no cookie name or value is on the page`, !/SECRETNAME|SECRETVALUE/.test(await page.getByTestId('signins-page').textContent()));
		const all = await page.getByTestId('signout-all').boundingBox();
		const one = await page.getByTestId('row-signout').first().boundingBox();
		if (touch) check(`@${w}: tap targets >= 44px (all ${Math.round(all.height)}, row ${Math.round(one.height)})`, all.height >= 43.5 && one.height >= 43.5);
		check(`@${w}: both buttons sit inside the window (${Math.round(all.x + all.width)}, ${Math.round(one.x + one.width)} <= ${w})`, all.x + all.width <= w + 0.5 && one.x + one.width <= w + 0.5);
		await shot(`page-${w}`);

		if (w === 1440) {
			// per-site sign out, behind a confirm; Cancel changes nothing
			await page.locator('[data-testid=browser-login]', { hasText: 'alpha-test.example' }).getByTestId('row-signout').click();
			await page.getByRole('alertdialog').waitFor();
			check('@1440: the per-site confirm names the site', /Sign out of alpha-test\.example\?/.test(await page.getByRole('alertdialog').textContent()));
			await shot('confirm-site-1440');
			await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click(); await settle();
			check('@1440: Cancel signs out of nothing', (await sites()).length === 3);
			await page.locator('[data-testid=browser-login]', { hasText: 'alpha-test.example' }).getByTestId('row-signout').click();
			await page.getByRole('alertdialog').getByRole('button', { name: 'Sign out' }).click(); await settle();
			check('@1440: signing out of one site removes only that site from the temp profile', (await sites()).join() === 'beta-test.example,google.com');
			check('@1440: and the row is gone from the page', (await page.getByTestId('browser-login').count()) === 2);
		}
		if (w === 390) {
			await page.getByTestId('signout-all').click();
			await page.getByRole('alertdialog').waitFor();
			check('@390: the confirm for everything is a dialog that says Google too', /Google included/.test(await page.getByRole('alertdialog').textContent()));
			await shot('confirm-all-390');
			const d = await page.getByRole('alertdialog').boundingBox();
			check(`@390: the dialog fits the phone (${Math.round(d.x)}..${Math.round(d.x + d.width)} of 390)`, d.x >= 0 && d.x + d.width <= 390.5);
			await page.getByRole('alertdialog').getByRole('button', { name: 'Sign out of everything' }).click(); await settle();
			check('@390: Sign out of everything clears the whole temp profile', (await sites()).length === 0);
			check('@390: the page then says there are no sites', (await page.getByTestId('signins-empty').count()) === 1 && (await page.getByTestId('signout-all').count()) === 0);
			await shot('empty-390');
		}
		first = false;
	}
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
