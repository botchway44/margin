// The Updates count in the sidebar sits at the FAR RIGHT of its row, in the same slot as the shortcut hint, in the REAL Electron app,
// THROWAWAY store (:8251), page server (:8252), temp profile. Build the page once first (cd ui/apps/chat && npm run build).
// At 1440, with 1, 13 and 120 unread (shows "99+"): the count's box is inside the row, right-aligned with the other rows' shortcut hints, clear of
// the icon, the label and the rows above and below; the shortcut is hidden while a count shows; row hover and keyboard focus swap the shortcut in, in
// the SAME box (no layout shift); labels stay aligned with the other rows; with no unread the shortcut shows at rest. At 390 a phone has no row: the pill
// at the top right holds the count. Cropped pictures (light and dark, at rest and hovered) go to $NAV_BADGE_SHOTS (read them).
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

	const box = (e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width, h: r.height }; };
	const geometry = () => page.evaluate(() => {
		const box = (e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width, h: r.height }; };
		const rowOf = (name) => [...document.querySelectorAll('aside a, aside button')].find((e) => new RegExp('^' + name + '(\\s|$)').test(e.textContent.trim()) && e.getBoundingClientRect().width > 0);
		const rows = Object.fromEntries(['Scheduled', 'Updates', 'Systems'].map((n) => [n, rowOf(n)]));
		const labelOf = (row, name) => [...row.querySelectorAll('span')].find((e) => e.textContent.trim() === name && e.children.length === 0);
		const badge = document.querySelector('[data-testid=updates-badge]');
		const info = (row, name) => { const kbd = row.querySelector('kbd'); const slot = row.querySelector('[data-testid=row-slot]'); return { row: box(row), icon: box(row.querySelector('svg')), label: box(labelOf(row, name)), kbd: kbd && getComputedStyle(kbd).display !== 'none' ? { ...box(kbd), opacity: Number(getComputedStyle(kbd).opacity) } : null, slot: slot ? box(slot) : null }; };
		return { updates: info(rows.Updates, 'Updates'), scheduled: info(rows.Scheduled, 'Scheduled'), systems: info(rows.Systems, 'Systems'), badge: badge ? { ...box(badge), opacity: Number(getComputedStyle(badge).opacity), text: badge.textContent.trim(), bg: getComputedStyle(badge).backgroundColor } : null, side: box(rows.Updates.closest('aside') ?? document.body), vw: window.innerWidth };
	});
	const overlap = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
	const near = (a, b, d = 1.5) => Math.abs(a - b) <= d;
	const solid = (bg) => !/\/\s*[\d.]+%?\s*\)|rgba\(/.test(bg) || /\/\s*1\s*\)|,\s*1\s*\)/.test(bg);
	const focusRow = (on) => page.evaluate((focus) => { const row = [...document.querySelectorAll('aside a, aside button')].find((e) => /^Updates(\s|$|\d)/.test(e.textContent.trim()) && e.getBoundingClientRect().width > 0); if (focus) row.focus(); else row.blur(); }, on);
	const shoot = async (name, g) => {
		const r = g.updates.row;
		await page.screenshot({ path: path.join(SHOTS, name), clip: { x: Math.max(0, r.left - 12), y: r.top - 56, width: Math.min(r.w + 24, 600), height: r.h + 112 } });
	};

	// 390: a phone's sidebar has no Updates row (the page has none either); its count is the pill at the top right, a count INSIDE the pill, right of the bell
	await size(390, 900);
	for (const [unread, text] of [[13, "13"], [1, "1"], [120, "99+"]]) {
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

	await size(1440, 900);
	// no unread: the shortcut shows at rest, as on every other row, and there is no count
	seed(0);
	{
		await page.evaluate(() => { location.hash = '#/'; location.reload(); });
		await page.waitForTimeout(2500);
		const none = await page.evaluate(() => { const row = [...document.querySelectorAll('aside a, aside button')].find((e) => /^Updates(\s|$)/.test(e.textContent.trim())); const k = row?.querySelector('kbd'); return { badges: document.querySelectorAll('[data-testid=updates-badge]').length, kbd: k ? Number(getComputedStyle(k).opacity) : -1 }; });
		check(`0@1440 (0 unread): no count, and the shortcut shows at rest (opacity ${none.kbd})`, none.badges === 0 && none.kbd === 1);
	}
	for (const [unread, text] of [[13, '13'], [1, '1'], [120, '99+']]) {
		seed(unread);
		await open(1440);
		const g = await geometry();
		const tag = `@1440 (${unread} unread)`;
		const b = g.badge;
		check(`1${tag}: the count reads "${text}" (${b.text})`, b.text === text);
		check(`2${tag}: its box is inside its row and the sidebar (row ${Math.round(g.updates.row.left)}-${Math.round(g.updates.row.right)}, count ${Math.round(b.left)}-${Math.round(b.right)})`, b.left >= g.updates.row.left && b.right <= g.updates.row.right && b.top >= g.updates.row.top && b.bottom <= g.updates.row.bottom && b.right <= g.side.right && b.left >= g.side.left);
		check(`3${tag}: it is right-aligned with the shortcut hints of the rows above and below (right edges ${Math.round(b.right)} and ${Math.round(g.scheduled.kbd.right)})`, near(b.right, g.scheduled.kbd.right) && near(b.right, g.systems.kbd.right));
		check(`4${tag}: it does not touch the icon, the label or the rows above and below`, !overlap(b, g.updates.icon) && !overlap(b, g.updates.label) && b.left >= g.updates.label.right && b.top >= g.scheduled.row.bottom && b.bottom <= g.systems.row.top);
		check(`5${tag}: labels stay aligned (label left ${Math.round(g.updates.label.left)} vs ${Math.round(g.scheduled.label.left)} and ${Math.round(g.systems.label.left)}; icons ${Math.round(g.updates.icon.left)} vs ${Math.round(g.scheduled.icon.left)})`, near(g.updates.label.left, g.scheduled.label.left) && near(g.updates.label.left, g.systems.label.left) && near(g.updates.icon.left, g.scheduled.icon.left) && near(g.updates.row.h, g.scheduled.row.h));
		check(`6${tag}: at rest the count shows and the Updates shortcut is hidden, while the other rows keep theirs`, b.opacity === 1 && g.updates.kbd.opacity === 0 && g.scheduled.kbd.opacity === 1);
		check(`7${tag}: the fill is solid (${b.bg}) and nothing overflows horizontally`, solid(b.bg) && (await noOverflow()));
		await page.mouse.move(2, 2);
		if (unread === 13 || unread === 120) await shoot(`rows-${unread}-light.png`, g);

		// hover swaps the shortcut in, same box
		const r = g.updates.row;
		await page.mouse.move((r.left + r.right) / 2, (r.top + r.bottom) / 2);
		await page.waitForTimeout(500);
		const h = await geometry();
		check(`8${tag}: hovering the row hides the count and shows the shortcut in the same box (kbd ${Math.round(h.updates.kbd.left)}-${Math.round(h.updates.kbd.right)} vs count ${Math.round(b.left)}-${Math.round(b.right)})`, h.badge.opacity === 0 && h.updates.kbd.opacity === 1 && near(h.updates.kbd.right, b.right) && near(h.updates.slot.w, g.updates.slot.w, 0.5) && near(h.updates.slot.left, g.updates.slot.left, 0.5) && near(h.updates.label.left, g.updates.label.left));
		if (unread === 13) await shoot('rows-13-hover-light.png', h);
		await page.mouse.move(2, 2);
		await page.waitForTimeout(400);

		// keyboard focus does the same
		await page.keyboard.press('Shift');
		await focusRow(true);
		await page.waitForTimeout(500);
		const f = await geometry();
		check(`9${tag}: keyboard focus on the row swaps the shortcut in, in the same box`, f.badge.opacity === 0 && f.updates.kbd.opacity === 1 && near(f.updates.kbd.right, b.right) && near(f.updates.slot.w, g.updates.slot.w, 0.5));
		await focusRow(false);
		if (unread === 13) {
			await page.evaluate(() => document.documentElement.classList.add('dark'));
			await page.waitForTimeout(300);
			await shoot('rows-13-dark.png', g);
			await page.mouse.move((r.left + r.right) / 2, (r.top + r.bottom) / 2);
			await page.waitForTimeout(500);
			await shoot('rows-13-hover-dark.png', g);
			await page.mouse.move(2, 2);
			await page.evaluate(() => document.documentElement.classList.remove('dark'));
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
