// The Updates count in the sidebar is a badge on the top right of the bell icon, never a number floating mid-row, in the REAL Electron app,
// THROWAWAY store (:8251), page server (:8252), temp profile. Build the page once first (cd ui/apps/chat && npm run build).
// At 1440 (the sidebar rows) and 390 (a phone has no row: the pill at the top right), with 1, 12 and 120 unread (shows "99+"): the badge box overlaps the icon's top-right corner, sits left of the label text,
// does not overlap the label or the shortcut hint, is inside the sidebar (not clipped by its edge) and not cut by the icon box, has a solid
// fill, and nothing overflows horizontally. Cropped pictures of the sidebar rows (light and dark) go to $NAV_BADGE_SHOTS (read them).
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
const dist = pageFor('http://127.0.0.1:8251');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nav-badge-'));
const STORE = 'http://127.0.0.1:8251';
const UIPORT = 8252;
const UI = `http://127.0.0.1:${UIPORT}`;
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const wait = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };

const ui = http.createServer((req, res) => {
	const pathname = new URL(req.url, 'http://x').pathname;
	if (pathname === '/health') return res.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"ok"}');
	if (pathname === '/slots') return res.writeHead(200, { 'content-type': 'application/json' }).end('[]');
	const file = path.join(dist, pathname === '/' ? 'index.html' : pathname);
	if (req.method === 'GET' && file.startsWith(dist) && fs.existsSync(file) && fs.statSync(file).isFile()) {
		res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
		return fs.createReadStream(file).pipe(res);
	}
	res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
});
await new Promise((r) => ui.listen(UIPORT, '127.0.0.1', r));
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8251', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:8253', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore' });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

const SHOTS = process.env.NAV_BADGE_SHOTS || os.tmpdir();
const now = Math.floor(Date.now() / 1000);
const seed = (unread) => fs.writeFileSync(path.join(tmp, 'schedule', 'updates.json'), JSON.stringify(Array.from({ length: unread }, (_, n) => ({ id: `u-${String(n).padStart(8, '0')}`, time: now - 60 * (n + 1), job: 'j-none', jobName: 'Morning inbox', kind: 'report', urgent: false, title: `Update ${n + 1}`, body: 'Body.', read: false, notified: true }))));
fs.mkdirSync(path.join(tmp, 'schedule'), { recursive: true });
seed(12);

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
try {
	const page = await app.firstWindow();
	const size = async (width, height) => { await setViewport(app, page, width, height, 500); };
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });

	const open = async (width) => {
		await page.evaluate(() => { location.hash = '#/'; location.reload(); });
		await page.waitForLoadState('load');
		await page.waitForTimeout(1500);
		// the sidebar's rows are not on a phone's page until its key (labelled by the state it is in) opens it
		if (!(await page.getByTestId('updates-badge').first().isVisible().catch(() => false))) {
			if (width >= 768) await page.keyboard.press('Meta+b');
			else await page.locator('[aria-label="Collapse navigation"], [aria-label="Expand navigation"]').filter({ visible: true }).last().click();
			await page.waitForTimeout(900);
		}
		if (process.env.DEBUG_NB) console.log(await page.evaluate(() => JSON.stringify({ asides: document.querySelectorAll('aside').length, inert: [...document.querySelectorAll('[inert]')].map((e) => e.tagName + '.' + String(e.className).slice(0, 60)), badges: document.querySelectorAll('[data-testid=updates-badge]').length, labels: [...document.querySelectorAll('button[aria-label]')].map((b) => b.getAttribute('aria-label') + '@' + Math.round(b.getBoundingClientRect().left) + ',' + Math.round(b.getBoundingClientRect().top)).slice(0, 14), hash: location.hash })));
		await page.getByTestId('updates-badge').first().waitFor({ timeout: 20000 });
		await page.waitForTimeout(700); // the rows fade in
	};

	const geometry = () => page.evaluate(() => {
		const badge = document.querySelector('[data-testid=updates-badge]');
		const row = badge.closest('a, button');
		const box = (e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
		const icon = row.querySelector('svg');
		const label = [...row.querySelectorAll('span')].find((e) => /^Updates$/.test(e.textContent.trim()) && !e.contains(badge));
		const hint = row.querySelector('kbd');
		const side = row.closest('[data-slot=sidebar], aside, nav') ?? document.body;
		const visible = (e) => e && e.getBoundingClientRect().width > 0 && getComputedStyle(e).display !== 'none';
		return { badge: box(badge), icon: box(icon), label: label ? box(label) : null, hint: visible(hint) ? box(hint) : null, row: box(row), side: box(side), text: badge.textContent.trim(), bg: getComputedStyle(badge).backgroundColor, vw: window.innerWidth };
	});
	const overlap = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

	// 390: a phone's sidebar has no Updates row (the page has none either); its count is the pill at the top right, a count INSIDE the pill, right of the bell
	await size(390, 900);
	for (const [unread, text] of [[12, '12'], [1, '1'], [120, '99+']]) {
		seed(unread);
		await page.evaluate(() => { location.hash = '#/'; location.reload(); });
		await page.getByTestId('updates-pill-count').waitFor({ timeout: 20000 });
		await page.waitForTimeout(700);
		const g = await page.evaluate(() => {
			const count = document.querySelector('[data-testid=updates-pill-count]');
			const pill = count.closest('a, button');
			const box = (e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
			const bell = pill.querySelector('svg');
			return { count: box(count), pill: box(pill), bell: box(bell), text: count.textContent.trim(), bg: getComputedStyle(count).backgroundColor, vw: window.innerWidth, rowBadges: document.querySelectorAll('[data-testid=updates-badge]').length };
		});
		const tag = `@390 (${unread} unread)`;
		check(`8${tag}: the pill count reads "${text}" (${g.text})`, g.text === text);
		check(`8b${tag}: it is inside the pill, right of the bell, and not clipped by the window`, g.count.left >= g.bell.right && g.count.right <= g.pill.right && g.count.top >= g.pill.top && g.count.bottom <= g.pill.bottom && g.pill.right <= g.vw);
		check(`8c${tag}: no sidebar row badge exists on a phone, and nothing overflows`, g.rowBadges === 0 && (await noOverflow()));
		if (unread === 12) {
			const b = await page.getByTestId('updates-pill-count').locator('xpath=ancestor::*[self::a or self::button][1]').boundingBox();
			await page.screenshot({ path: path.join(SHOTS, 'pill-390-light.png'), clip: { x: Math.max(0, b.x - 12), y: Math.max(0, b.y - 12), width: Math.min(390 - Math.max(0, b.x - 12), b.width + 24), height: b.height + 24 } });
			await page.evaluate(() => document.documentElement.classList.add('dark'));
			await page.waitForTimeout(300);
			await page.screenshot({ path: path.join(SHOTS, 'pill-390-dark.png'), clip: { x: Math.max(0, b.x - 12), y: Math.max(0, b.y - 12), width: Math.min(390 - Math.max(0, b.x - 12), b.width + 24), height: b.height + 24 } });
			await page.evaluate(() => document.documentElement.classList.remove('dark'));
		}
	}

	for (const width of [1440]) {
		await size(width, 900);
		for (const [unread, text] of [[12, '12'], [1, '1'], [120, '99+']]) {
			seed(unread);
			await open(width);
			const g = await geometry();
			const tag = `@${width} (${unread} unread)`;
			check(`1${tag}: the badge reads "${text}" (${g.text})`, g.text === text);
			check(`2${tag}: it touches the icon box at its top-right corner (within 2px) and the bell stays visible`, overlap(g.badge, { left: g.icon.left - 2, right: g.icon.right + 2, top: g.icon.top - 2, bottom: g.icon.bottom + 2 }) && g.badge.right > (g.icon.left + g.icon.right) / 2 && g.badge.top < (g.icon.top + g.icon.bottom) / 2);
			check(`3${tag}: it sits left of the label and does not overlap it or the shortcut hint`, g.label && g.badge.right <= g.label.left + 1 && !overlap(g.badge, g.label) && (!g.hint || !overlap(g.badge, g.hint)));
			check(`4${tag}: it is inside the row and the window, not clipped at the edge (badge left ${Math.round(g.badge.left)}, sidebar left ${Math.round(g.side.left)}, top ${Math.round(g.badge.top)}, row top ${Math.round(g.row.top)})`, g.badge.left >= g.side.left && g.badge.top >= g.row.top - 6 && g.badge.right <= g.vw && g.badge.left >= 0);
			check(`5${tag}: the fill is solid (${g.bg})`, !/\/\s*[\d.]+%?\s*\)|rgba\(/.test(g.bg) || /\/\s*1\s*\)|,\s*1\s*\)/.test(g.bg));
			check(`6${tag}: no horizontal overflow`, await noOverflow());
			if (unread === 12 || unread === 120) {
				const row = page.getByTestId('updates-badge').first().locator('xpath=ancestor::*[self::a or self::button][1]');
				const rb = await row.boundingBox();
				const clip = { x: Math.max(0, rb.x - 12), y: Math.max(0, rb.y - 60), width: Math.min(width - Math.max(0, rb.x - 12), rb.width + 24), height: rb.height + 120 };
				await page.screenshot({ path: path.join(SHOTS, `rows-${width}-${unread}-light.png`), clip });
				await page.evaluate(() => document.documentElement.classList.add('dark'));
				await page.waitForTimeout(300);
				await page.screenshot({ path: path.join(SHOTS, `rows-${width}-${unread}-dark.png`), clip });
				const dg = await geometry();
				check(`7${tag}: in dark the badge is still on the icon corner and solid (${dg.bg})`, overlap(dg.badge, { left: dg.icon.left - 2, right: dg.icon.right + 2, top: dg.icon.top - 2, bottom: dg.icon.bottom + 2 }));
				await page.evaluate(() => document.documentElement.classList.remove('dark'));
			}
		}
	}
} catch (error) {
	console.log('FAIL', error);
	await (await app.firstWindow()).screenshot({ path: path.join(SHOTS, 'fail.png') }).catch(() => {});
	results.push(false);
} finally {
	await app.close().catch(() => {});
	store.kill();
	ui.close();
	fs.rmSync(profile, { recursive: true, force: true });
	fs.rmSync(tmp, { recursive: true, force: true });
	console.log(results.every(Boolean) ? `ALL ${results.length} OK` : `${results.filter((x) => !x).length} FAILED of ${results.length}`);
	process.exit(results.every(Boolean) ? 0 : 1);
}
