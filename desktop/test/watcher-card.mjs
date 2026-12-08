// The Systems page's "Background watcher" card, in the REAL Electron app against a THROWAWAY store (:8221), page server (:8222) and temp profile.
// A FAKE launchctl (a shell script that keeps one state file) replaces the real one through MARGIN_WATCHER_LAUNCHCTL, and the label and the
// LaunchAgents folder are throwaway too: nothing real is installed. The UI must be built with the throwaway store:
//   (cd ui/apps/chat && VITE_STORE_URL=http://127.0.0.1:8221 npm run build)
// Checks (at 1440 and 390): the card starts Off; Turn on asks first (one line, Cancel installs nothing); confirming installs through `bootstrap`
// (never load); the pill says On; a restart after a crash shows "Restarted 2 min ago" and the Recent restarts dialog lists it in plain words;
// Turn off removes it through `bootout`; the pill sits at the top right with the buttons under it, buttons are 44px on a phone, no overflow.
import { _electron as electron } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const dist = path.resolve(dir, '../ui/apps/chat/dist');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'watcher-card-'));
const PORT = 8221;
const STORE = `http://127.0.0.1:${PORT}`;
const UIPORT = 8222;
const UI = `http://127.0.0.1:${UIPORT}`;
const LABEL = 'app.margin.store.e2e';
const results = [];
const check = (n, ok) => (results.push(Boolean(ok)), console.log(ok ? 'ok  ' : 'FAIL', n));
const wait = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };

// the fake launchctl: keeps "loaded" in one file, logs every call
const agents = path.join(tmp, 'agents');
const fake = path.join(tmp, 'fake-launchctl.sh');
const state = path.join(tmp, 'loaded');
const calls = path.join(tmp, 'calls.log');
fs.writeFileSync(fake, `#!/bin/bash
echo "$@" >> "${calls}"
case "$1" in
  bootstrap) if [ -f "${tmp}/fail" ]; then echo "Bootstrap failed: 5: Input/output error"; exit 5; fi; touch "${state}"; exit 0 ;;
  bootout) if [ -f "${state}" ]; then rm -f "${state}"; exit 0; else echo "Could not find service"; exit 113; fi ;;
  print) if [ -f "${state}" ]; then printf 'state = running\\npid = 4242\\n'; exit 0; else echo "Could not find service"; exit 113; fi ;;
  *) echo "unknown"; exit 1 ;;
esac
`, { mode: 0o755 });
// every call except the status checks the page makes every few seconds
const callLog = () => (fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').split('\n').filter((l) => l && !l.startsWith('print ')).join('\n') : '');
const plist = path.join(agents, `${LABEL}.plist`);

const ui = http.createServer((req, res) => {
	const pathname = new URL(req.url, 'http://x').pathname;
	if (pathname === '/health') return res.writeHead(fs.existsSync(path.join(tmp, 'model-down')) ? 503 : 200, { 'content-type': 'application/json' }).end('{"status":"ok"}'); // the model's health: a flag file takes it down
	if (pathname === '/slots') return res.writeHead(200, { 'content-type': 'application/json' }).end('[]');
	const file = path.join(dist, pathname === '/' ? 'index.html' : pathname);
	if (req.method === 'GET' && file.startsWith(dist) && fs.existsSync(file) && fs.statSync(file).isFile()) {
		res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
		return fs.createReadStream(file).pipe(res);
	}
	res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
});
await new Promise((r) => ui.listen(UIPORT, '127.0.0.1', r));
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', String(PORT), '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:8223', '--allow-origin', UI], {
	cwd: storeDir, stdio: 'ignore', env: { ...process.env, MARGIN_WATCHER_LAUNCHCTL: fake, MARGIN_WATCHER_LABEL: LABEL, MARGIN_WATCHER_DIR: agents }
});
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE, MARGIN_TEST_OFFSCREEN: '1' } });
try {
	const page = await app.firstWindow();
	const size = async (width, height) => { await page.setViewportSize({ width, height }); await page.waitForTimeout(500); };
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	// the status dot of a row: its state, painted colour, shape (hollow ring or solid), size, and the words that name the state
	const dotOf = (rowTestId) => page.getByTestId(rowTestId).evaluate((row) => {
		const d = row.querySelector('[data-testid=status-dot]');
		const probe = (cls) => { const e = document.createElement('span'); e.className = cls; document.body.appendChild(e); const c = getComputedStyle(e).backgroundColor; e.remove(); return c; };
		const cs = getComputedStyle(d);
		const pill = row.querySelector('[data-testid=row-status]');
		return { state: d.dataset.state, bg: cs.backgroundColor, border: cs.borderTopWidth, w: d.getBoundingClientRect().width, hidden: d.getAttribute('aria-hidden'), words: pill.innerText.trim(), pillBg: getComputedStyle(pill).backgroundColor, pillText: getComputedStyle(pill).color, destructive: probe('bg-destructive'), foreground: probe('bg-foreground'), animation: cs.animationName };
	});
	const goSystems = async () => { await page.evaluate(() => { location.hash = '#/systems'; location.reload(); }); await page.getByTestId('watcher-row').waitFor({ timeout: 25000 }); };
	// the first-load skeleton: hold the watcher's first answer back, and the card must be a skeleton (not "Loading..." text, not a half card)
	const skeletonFirst = async () => {
		await page.route('**/api/watcher', async (route) => { await new Promise((r) => setTimeout(r, 2500)); await route.continue(); });
		await page.evaluate(() => { location.hash = '#/systems'; location.reload(); });
		const sk = page.getByTestId('watcher-loading');
		await sk.waitFor({ timeout: 25000 });
		const during = await page.evaluate(() => ({ skeleton: document.querySelectorAll('[data-testid=watcher-loading]').length, row: document.querySelectorAll('[data-testid=watcher-row]').length, h: document.querySelector('[data-testid=watcher-loading]').getBoundingClientRect().height, text: document.querySelector('[data-testid=watcher-loading]').innerText.trim() }));
		await page.getByTestId('watcher-row').waitFor({ timeout: 25000 });
		await page.unroute('**/api/watcher');
		return { during, after: await page.evaluate(() => ({ skeleton: document.querySelectorAll('[data-testid=watcher-loading]').length, row: document.querySelectorAll('[data-testid=watcher-row]').length })) };
	};
	const pill = () => page.getByTestId('watcher-row').getByTestId('row-status').innerText();
	const events = path.join(tmp, 'watcher', 'events.jsonl');
	page.on('pageerror', (e) => process.env.DEBUG_PAGE && console.log('PAGEERR', String(e).slice(0, 300)));
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });

	for (const width of [1440, 390]) {
		await size(width, 900);
		await goSystems();
		const first = await skeletonFirst();
		check(`0@${width}: on first load the card is ONE skeleton block (no row yet, tall enough to hold the card, no "Loading" words), then the row replaces it`, first.during.skeleton === 1 && first.during.row === 0 && first.during.h >= 40 && !/loading/i.test(first.during.text) && first.after.skeleton === 0 && first.after.row === 1);
		check(`1@${width}: the card says Off, offers Turn on, and nothing is installed`, (await pill()) === 'Off' && (await page.getByTestId('watcher-on').count()) === 1 && !fs.existsSync(plist) && callLog() === '');
		const off = await dotOf('watcher-row');
		check(`1b@${width}: Off is a hollow grey ring (transparent fill, a border), not red and not solid, 8px, with the words "Off" as its accessible text`, off.state === 'stopped' && off.bg === 'rgba(0, 0, 0, 0)' && parseFloat(off.border) >= 1 && off.w === 8 && off.hidden === 'true' && off.words === 'Off' && off.bg !== off.destructive);
		const modelUp = await dotOf('model-row');
		fs.writeFileSync(path.join(tmp, 'model-down'), '');
		await goSystems();
		const modelDown = await wait(async () => { const d = await dotOf('model-row'); return d.state === 'down' ? d : null; }, 15000);
		fs.rmSync(path.join(tmp, 'model-down'));
		check(`1c@${width}: the Chat model row is a foreground dot while it runs and a RED dot (destructive token, solid) with a destructive-tinted pill once it is down; the words say Running / Stopped`, modelUp.state === 'running' && modelUp.bg === modelUp.foreground && modelUp.words === 'Running' && Boolean(modelDown) && modelDown.bg === modelDown.destructive && modelDown.words === 'Stopped' && modelDown.pillText !== modelUp.pillText && modelDown.pillBg !== modelUp.pillBg);
		await goSystems();
		const box = await page.getByTestId('watcher-row').evaluate((row) => { const p = row.querySelector('[data-testid=row-status]').getBoundingClientRect(); const b = row.querySelector('[data-testid=status-actions-buttons]').getBoundingClientRect(); return { pillBottom: p.bottom, btnTop: b.top, pillRight: p.right, btnRight: b.right, btnH: Math.min(...[...row.querySelectorAll('button')].map((x) => x.getBoundingClientRect().height)) }; });
		check(`2@${width}: the pill is above the buttons and both end at the same right edge`, box.pillBottom <= box.btnTop + 1 && Math.abs(box.pillRight - box.btnRight) <= 2);
		if (width === 390) check('2b@390: the buttons are at least 44px tall', box.btnH >= 44);
		check(`2c@${width}: no horizontal overflow`, await noOverflow());

		await page.getByTestId('watcher-on').click();
		const consent = page.getByTestId('watcher-consent');
		await consent.waitFor({ timeout: 8000 });
		const text = await consent.innerText();
		check(`3@${width}: Turn on asks first, in plain words, about a login item that can be removed here`, /login item/i.test(text) && /remove it here/i.test(text) && fs.existsSync(plist) === false);
		for (const scheme of ['light', 'dark']) {
			await page.emulateMedia({ colorScheme: scheme });
			await page.evaluate((dark) => document.documentElement.classList.toggle('dark', dark), scheme === 'dark');
			await page.waitForTimeout(450); // the dialog finishes its open animation (it grows from 95%)
			const geo = await page.evaluate(() => {
				const q = (id) => document.querySelector(`[data-testid=${id}]`);
				const dlg = q('watcher-consent').getBoundingClientRect();
				const close = [...q('watcher-consent').querySelectorAll('button')].find((b) => b.textContent.includes('Close')).getBoundingClientRect();
				const texts = ['watcher-consent-title', 'watcher-consent-text'].map((id) => q(id));
				const textRect = (el) => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect(); };
				const hit = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
				return {
					overlap: texts.some((t) => hit(textRect(t), close)),
					clipped: texts.some((t) => t.scrollWidth > t.clientWidth) || q('watcher-consent').scrollWidth > q('watcher-consent').clientWidth,
					inset: Math.min(...texts.map((t) => textRect(t).left - dlg.left)),
					closeInside: close.right <= dlg.right && close.top >= dlg.top,
					buttonsH: Math.min(...[...q('watcher-consent').querySelectorAll('button')].map((b) => b.getBoundingClientRect().height))
				};
			});
			if (process.env.DEBUG_PAGE) console.log('GEO', JSON.stringify(geo));
			check(`3d@${width}/${scheme}: the close chip overlaps no text, nothing is clipped, text is inset >= 16px, the chip is inside the dialog`, !geo.overlap && !geo.clipped && geo.inset >= 16 && geo.closeInside);
			if (width === 390) check(`3e@390/${scheme}: dialog buttons are at least 44px tall`, geo.buttonsH >= 44);
		}
		await page.emulateMedia({ colorScheme: 'light' });
		await page.evaluate(() => document.documentElement.classList.remove('dark'));
		const bounds = await page.evaluate(() => ({ x: window.screenX, y: window.screenY }));
		if (process.env.DEBUG_PAGE) console.log('BOUNDS', JSON.stringify(bounds));
		check(`3f@${width}: the test window is off every display (never on the person's screen)`, bounds.x < -1000 && bounds.y < -1000);
		await page.getByRole('button', { name: 'Not now' }).click();
		await page.waitForTimeout(300);
		check(`3b@${width}: Cancel installs nothing`, !fs.existsSync(plist) && callLog() === '' && (await pill()) === 'Off');
		check(`3c@${width}: the consent dialog fits (no overflow)`, await noOverflow());

		// a failed install keeps the dialog open and says why, in words
		fs.writeFileSync(path.join(tmp, 'fail'), '');
		await page.getByTestId('watcher-on').click();
		await page.getByTestId('watcher-consent-yes').click();
		const problem = await wait(async () => (await page.getByTestId('watcher-consent-problem').count()) && (await page.getByTestId('watcher-consent-problem').innerText()));
		check(`3g@${width}: a failed install stays in the dialog with a visible reason and installs nothing`, problem && /could not turn on/i.test(problem) && (await page.getByTestId('watcher-consent').isVisible()) && !fs.existsSync(plist));
		fs.rmSync(path.join(tmp, 'fail'));
		const yes = page.getByTestId('watcher-consent-yes');
		const before = await yes.evaluate((b) => ({ w: b.getBoundingClientRect().width, t: b.innerText }));
		await yes.click();
		const busy = await wait(async () => { const t = await yes.innerText().catch(() => ''); return /Turning on/.test(t) ? await yes.evaluate((b) => ({ w: b.getBoundingClientRect().width, h: b.getBoundingClientRect().height, t: b.innerText })) : null; }, 6000);
		check(`3h@${width}: while busy the button says "Turning on...", keeps its width, is not a dots-only square${width === 390 ? ' and is at least 44px tall' : ''}`, busy && /Turning on\.\.\./.test(busy.t) && Math.abs(busy.w - before.w) <= 1 && busy.w > 60 && (width > 768 || busy.h >= 44));
		check(`4@${width}: confirming installs the plist with the test label and says On`, Boolean(await wait(async () => (await pill()) === 'On')) && fs.existsSync(plist) && fs.readFileSync(plist, 'utf8').includes(`<string>${LABEL}</string>`));
		const on = await dotOf('watcher-row');
		check(`4a@${width}: On is a solid calm dot in the foreground colour (not red, not a ring), the words say On`, on.state === 'running' && on.bg === on.foreground && on.bg !== on.destructive && parseFloat(on.border) === 0 && on.words === 'On');
		const log = callLog();
		check(`4b@${width}: it used bootstrap on the gui domain, never load or unload`, /bootstrap gui\/\d+ /.test(log) && !/^(load|unload) /m.test(log));

		// a restart after a crash, written the way the store writes it, shows on the card
		fs.appendFileSync(events, JSON.stringify({ t: Date.now() / 1000 - 120, pid: 777, build: 'abc', reason: 'restarted-after-crash', previousExit: 'crash' }) + '\n');
		await goSystems();
		check(`5@${width}: the pill says Restarted 2 min ago`, (await pill()) === 'Restarted 2 min ago');
		check(`5b@${width}: the card counts it (1 restart in the last day) without jargon`, (await page.getByTestId('watcher-row').innerText()).includes('1 restart in the last day'));
		await page.getByTestId('watcher-restarts').click();
		const dlg = page.getByTestId('watcher-restarts-dialog');
		await dlg.waitFor({ timeout: 8000 });
		const rows = await dlg.getByTestId('watcher-event').allInnerTexts();
		check(`6@${width}: Recent restarts lists the crash and the first start in plain words, newest first`, rows.length === 2 && rows[0].includes('Stopped unexpectedly, then started again by the watcher') && rows[1].includes('Started for the first time') && !/pid|SIGKILL|launchd/i.test(rows.join(' ')));
		check(`6b@${width}: the dialog fits (no overflow)`, await noOverflow());
		await page.keyboard.press('Escape');
		await page.waitForTimeout(300);
		fs.writeFileSync(events, fs.readFileSync(events, 'utf8').split('\n').filter((l) => l && !l.includes('"pid": 777') && !l.includes('"pid":777')).join('\n') + '\n');

		await page.getByTestId('watcher-off').click();
		check(`7@${width}: Turn off removes the plist through bootout and the pill says Off`, Boolean(await wait(async () => (await pill()) === 'Off')) && !fs.existsSync(plist) && /bootout gui\/\d+\/app\.margin\.store\.e2e/.test(callLog()));
		fs.rmSync(calls, { force: true });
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
	console.log(results.every(Boolean) ? `ALL ${results.length} OK` : `${results.filter((x) => !x).length} FAILED of ${results.length}`);
	process.exit(results.every(Boolean) ? 0 : 1);
}
