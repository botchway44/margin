// C-90 step 4, in the real app: screens A (the suggestion), B (the list), "not enough space" and "unsupported" at 1440, 1024, 768 and 390,
// light and dark, on a temp HOME whose PATH holds python3, uv, brew and llama-server that LOG and exit 99: none may be called.
// Asserts STATE and geometry (no horizontal overflow, tap targets >= 44 px, one decision per screen), not page text alone.
// Throwaway: two free ports picked at start (it never kills a process it did not start), temp HOME and data folder, a fake run.sh that serves a fake idle store. Never touches 8123/8124 or ~/.margin.
// Screenshots (1440 and 390, light and dark) go to $SHOTS (default: a temp folder, printed at the end).
import { electron } from './helpers/launch.mjs';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'firstrun-choose-')));
const shots = process.env.SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'firstrun-choose-shots-'));
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 40000) => { for (let t = 0; t < ms; t += 300) { if (await fn()) return true; await sleep(300); } return false; };
const pidOn = (port) => { try { return Number(execFileSync('lsof', ['-nP', '-t', `-iTCP:${port}`, '-sTCP:LISTEN']).toString().split('\n')[0]); } catch { return 0; } };
const killPort = (port) => { const pid = pidOn(port); if (pid) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } };
/** A port nothing listens on right now (the OS hands out an unused one). */
const freePort = () => new Promise((resolve, reject) => {
	const probe = net.createServer();
	probe.once('error', reject);
	probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
});
const UI_PORT = await freePort();
const STORE_PORT = await freePort();
const GB = 1024 ** 3;
const WIDTHS = [[1440, 900], [1024, 768], [768, 1024], [390, 844]];
fs.mkdirSync(shots, { recursive: true });

const bin = path.join(tmp, 'bin');
const calls = path.join(tmp, 'tool-calls.log');
fs.mkdirSync(bin);
for (const name of ['python3', 'uv', 'brew', 'llama-server']) fs.writeFileSync(path.join(bin, name), `#!/bin/sh\necho "${name} $*" >> ${JSON.stringify(calls)}\nexit 99\n`, { mode: 0o755 });
const server = path.join(tmp, 'fake-store.py');
fs.writeFileSync(server, `import json, sys\nfrom http.server import BaseHTTPRequestHandler, HTTPServer\nIDLE = {"state":"idle","id":"","doneBytes":0,"totalBytes":0,"bytesPerSecond":0,"secondsLeft":None,"message":"","path":None,"summary":None,"active":""}\nclass H(BaseHTTPRequestHandler):\n    def do_GET(self):\n        body = json.dumps(IDLE if self.path == '/api/downloads/status' else {"ok": True, "path": None, "recent": []}).encode()\n        self.send_response(200); self.send_header('content-type','application/json'); self.send_header('content-length', str(len(body))); self.end_headers(); self.wfile.write(body)\n    def log_message(self, *a): pass\nHTTPServer(('127.0.0.1', int(sys.argv[1])), H).serve_forever()\n`);
const fake = path.join(tmp, 'run.sh');
fs.writeFileSync(fake, `#!/bin/bash\ncase "$ONLY" in store) exec /usr/bin/python3 ${JSON.stringify(server)} ${STORE_PORT};; *) exit 1;; esac\n`, { mode: 0o755 });

/** Launch the real app on a Mac described by `probe`, run `fn(page, app)`, and close everything. */
async function onMac(name, probe, fn) {
	const home = path.join(tmp, `home-${name}`);
	fs.mkdirSync(home);
	let app;
	try {
		app = await electron.launch({
			args: [dir],
			env: {
				...process.env, HOME: home, PATH: `${bin}:/usr/bin:/bin`, LLAMA_UI_URL: `http://127.0.0.1:${UI_PORT}`, LLAMA_STORE_URL: `http://127.0.0.1:${STORE_PORT}`, LLAMA_RUN_SH: fake,
				MARGIN_DATA_DIR: path.join(tmp, `data-${name}`), MARGIN_TEST: '1', MARGIN_PROBE: JSON.stringify({ ...probe, chip: 'Apple M2' })
			}
		});
		const page = await app.firstWindow();
		await until(async () => page.url().endsWith('/firstrun/firstrun.html'));
		await fn(page, app);
	} finally {
		if (app) await app.close().catch(() => {});
		for (const p of [UI_PORT, STORE_PORT]) killPort(p); // only the ports this run picked, so only what this run started
	}
}

const screenIs = (page, name) => until(async () => (await page.evaluate(() => document.body.getAttribute('data-screen'))) === name, 20000);

/** The layout facts of the page, read from the DOM: overflow, the visible buttons and rows, their boxes. */
const facts = (page) => page.evaluate(() => {
	const box = (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom }; };
	const doc = document.documentElement;
	return {
		overflow: doc.scrollWidth > doc.clientWidth,
		width: doc.clientWidth,
		title: box(document.getElementById('title')),
		buttons: [...document.querySelectorAll('#buttons button, #back button')].map((b) => ({ id: b.getAttribute('data-testid'), ...box(b) })),
		rows: [...document.querySelectorAll('#rows button')].map((b) => ({ id: b.getAttribute('data-testid'), disabled: b.getAttribute('aria-disabled') === 'true', spans: b.children.length, ...box(b) })),
		focusInPage: document.activeElement && document.activeElement.id
	};
});

/** What every screen must hold at every width: no sideways scroll, controls inside the window, 44 px tap targets, nothing overlapping. */
async function geometry(page, label, [w, h]) {
	await page.setViewportSize({ width: w, height: h });
	await sleep(250);
	const f = await facts(page);
	const controls = [...f.buttons, ...f.rows];
	check(`${label} @${w}: no horizontal overflow`, !f.overflow);
	check(`${label} @${w}: every control is inside the window and at least 44 px tall`, controls.every((c) => c.x >= 0 && c.right <= f.width + 0.5 && c.h >= 44));
	check(`${label} @${w}: the title sits below the traffic-light strip`, f.title.y >= 40);
	const sorted = [...controls].sort((a, b) => a.y - b.y || a.x - b.x);
	check(`${label} @${w}: no control overlaps another`, sorted.every((c, i) => i === 0 || sorted[i - 1].bottom <= c.y + 0.5 || sorted[i - 1].right <= c.x + 0.5));
	return f;
}

try {
	check('the two ports this run picked are free before the test', !pidOn(UI_PORT) && !pidOn(STORE_PORT));

	// ---- a 24 GB Mac with 212 GB free: screens 0, A, B ----
	await onMac('a', { ramBytes: 24 * GB, freeDiskBytes: 212e9, arch: 'arm64' }, async (page, app) => {
		const args = await app.evaluate(({ app: a }) => process.argv.concat(a.commandLine.hasSwitch('use-mock-keychain') ? ['--use-mock-keychain-seen'] : []));
		check('the app runs with the mock keychain (no Keychain dialog)', args.includes('--use-mock-keychain') || args.includes('--use-mock-keychain-seen'));
		const csp = [];
		page.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) csp.push(m.text()); });
		await page.reload();
		check('screen A shows', await screenIs(page, 'suggest'));
		check('the page declares a strict Content-Security-Policy and still works under it (no violation, buttons drawn)', (await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')) === "default-src 'none'; script-src 'self'; style-src 'self'" && csp.length === 0 && (await page.locator('#buttons button').count()) === 2);
		check('screen A: the empty list is hidden from screen readers', await page.evaluate(() => { const u = document.getElementById('rows'); return u.hidden && getComputedStyle(u).display === 'none'; }));
		check('the page has no leftover placeholder (no raw state dump)', (await page.locator('[data-testid="firstrun-state"]').count()) === 0);

		for (const size of WIDTHS) {
			const f = await geometry(page, 'screen A', size);
			check(`screen A @${size[0]}: exactly two buttons, the first one is the download`, f.buttons.length === 2 && f.buttons[0].id === 'btn-start' && f.buttons[1].id === 'btn-chooseAnother');
			check(`screen A @${size[0]}: no list rows and the title has the focus`, f.rows.length === 0 && f.focusInPage === 'title');
		}
		const a = await page.evaluate(() => ({ title: document.getElementById('title').textContent, card: document.getElementById('card').innerText, lines: document.getElementById('lines').innerText, primary: document.querySelector('[data-testid="btn-start"]').textContent }));
		check('screen A says the 12B model, its size, this Mac\'s memory and the helper', a.title === 'Margin will set up a model for you' && a.card.includes('Gemma 4 12B') && a.card.includes('24 GB of memory') && a.lines.includes('3.9 GB helper') && a.primary === 'Download 11.5 GB');
		for (const scheme of ['light', 'dark']) {
			await page.emulateMedia({ colorScheme: scheme });
			for (const size of [WIDTHS[0], WIDTHS[3]]) { await page.setViewportSize({ width: size[0], height: size[1] }); await sleep(250); await page.screenshot({ path: path.join(shots, `A-${scheme}-${size[0]}.png`) }); }
		}
		await page.emulateMedia({ colorScheme: 'light' });

		// the keyboard works: Tab reaches the second button, Enter opens the list
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.keyboard.press('Tab'); await page.keyboard.press('Tab');
		check('keyboard: Tab twice lands on "Choose another"', (await page.evaluate(() => document.activeElement.getAttribute('data-testid'))) === 'btn-chooseAnother');
		await page.keyboard.press('Enter');
		check('screen B shows after Enter', await screenIs(page, 'choose'));

		for (const size of WIDTHS) {
			const f = await geometry(page, 'screen B', size);
			check(`screen B @${size[0]}: nine rows (eight models and the file picker), each a label plus ONE line`, f.rows.length === 9 && f.rows.every((r) => r.spans === 2));
			check(`screen B @${size[0]}: Back is the only button`, f.buttons.length === 1 && f.buttons[0].id === 'btn-back');
		}
		const rowText = await page.evaluate(() => [...document.querySelectorAll('#rows button')].map((b) => [...b.children].map((c) => c.textContent)));
		check('screen B: the last row is the file picker', rowText[8][0] === 'Use a model file I already have');
		check('screen B: every model row line starts with its size', rowText.slice(0, 8).every(([, l]) => /^\d+\.\d GB/.test(l)));
		for (const scheme of ['light', 'dark']) {
			await page.emulateMedia({ colorScheme: scheme });
			for (const size of [WIDTHS[0], WIDTHS[3]]) { await page.setViewportSize({ width: size[0], height: size[1] }); await sleep(250); await page.screenshot({ path: path.join(shots, `B-${scheme}-${size[0]}.png`), fullPage: size[0] === 390 }); }
		}
		await page.emulateMedia({ colorScheme: 'light' });

		// a disabled row does nothing, even when forced; its reason text stays readable (contrast >= 4.5:1 on the page colour)
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.locator('[data-testid="row-large"]').click({ force: true });
		await sleep(1500);
		check('clicking a disabled row (forced) does nothing: still screen B, no error shown', (await page.evaluate(() => document.body.getAttribute('data-screen'))) === 'choose' && (await page.locator('#error').isHidden()));
		for (const scheme of ['light', 'dark']) {
			await page.emulateMedia({ colorScheme: scheme });
			await sleep(500); // the colours fade over 120 ms
			const ratio = await page.evaluate(() => {
				const lum = (c) => { const [r, g, b] = c.match(/[\d.]+/g).slice(0, 3).map((v) => { const x = Number(v) / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
				const row = document.querySelector('[data-testid="row-large"]');
				const fg = [row.querySelector('.row-line'), row.querySelector('.row-label')].map((n) => lum(getComputedStyle(n).color));
				const bg = lum(getComputedStyle(row).backgroundColor);
				return Math.min(...fg.map((f) => (Math.max(f, bg) + 0.05) / (Math.min(f, bg) + 0.05))) * (Number(getComputedStyle(row).opacity) === 1 ? 1 : 0);
			});
			check(`disabled row text contrast is at least 4.5:1 (${scheme}), no opacity stacked on it`, ratio >= 4.5);
		}
		await page.emulateMedia({ colorScheme: 'light' });

		// picking a row goes back to A with that model (the decision stays on one screen)
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.locator('[data-testid="row-small"]').click();
		check('picking "Gemma 4 E4B" returns to screen A suggesting it', await screenIs(page, 'suggest') && (await page.locator('#card').innerText()).includes('Gemma 4 E4B'));
		await page.locator('[data-testid="btn-chooseAnother"]').click();
		await screenIs(page, 'choose');
		await page.locator('[data-testid="btn-back"]').click();
		check('Back returns to screen A', await screenIs(page, 'suggest'));

		// screen 0 cannot be reached on a Mac that is not translocated, so the page draws a machine answer of that shape
		await page.evaluate(() => { window.firstrunFreeze = true; window.firstrunRender({ screen: 'move', data: {}, actions: ['moveToApplications'] }); });
		check('screen 0 shows', await screenIs(page, 'move'));
		for (const size of WIDTHS) {
			const f = await geometry(page, 'screen 0', size);
			check(`screen 0 @${size[0]}: exactly one button`, f.buttons.length === 1 && f.buttons[0].id === 'btn-moveToApplications');
		}
		for (const scheme of ['light', 'dark']) {
			await page.emulateMedia({ colorScheme: scheme });
			for (const size of [WIDTHS[0], WIDTHS[3]]) { await page.setViewportSize({ width: size[0], height: size[1] }); await sleep(250); await page.screenshot({ path: path.join(shots, `0-${scheme}-${size[0]}.png`) }); }
		}
	});

	// ---- 3.1 GB free: not enough space ----
	await onMac('b', { ramBytes: 24 * GB, freeDiskBytes: 3.1e9, arch: 'arm64' }, async (page) => {
		check('"not enough space" shows', await screenIs(page, 'no-space'));
		for (const size of WIDTHS) {
			const f = await geometry(page, 'no space', size);
			check(`no space @${size[0]}: two buttons (Check again, Choose another)`, f.buttons.length === 2 && f.buttons[0].id === 'btn-checkAgain');
		}
		const red = await page.evaluate(() => { const p = document.querySelector('#lines .line.danger'); return p ? [p.textContent, getComputedStyle(p).color] : null; });
		check('the red line gives the numbers and the way forward', red !== null && /Not enough space\. This needs 13\.1 GB free and you have 3\.1 GB\. Free up 10\.0 GB, then press Check again\./.test(red[0]));
		for (const scheme of ['light', 'dark']) { await page.emulateMedia({ colorScheme: scheme }); for (const size of [WIDTHS[0], WIDTHS[3]]) { await page.setViewportSize({ width: size[0], height: size[1] }); await sleep(250); await page.screenshot({ path: path.join(shots, `nospace-${scheme}-${size[0]}.png`) }); } }
	});

	// ---- an Intel Mac ----
	await onMac('c', { ramBytes: 16 * GB, freeDiskBytes: 100e9, arch: 'x64' }, async (page) => {
		check('"not supported" shows', await screenIs(page, 'unsupported'));
		for (const size of WIDTHS) {
			const f = await geometry(page, 'unsupported', size);
			check(`unsupported @${size[0]}: no button at all`, f.buttons.length === 0 && f.rows.length === 0);
		}
	});

	const logged = fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').trim() : '';
	check('python3, uv, brew and llama-server were never called', logged === '');
} finally {
	for (const p of [UI_PORT, STORE_PORT]) killPort(p); // only the ports this run picked, so only what this run started
	fs.rmSync(tmp, { recursive: true, force: true }); // the temp HOME, data folders, shims and fake store this run made, even when a check threw
}
check('the temp folders this run made are gone', !fs.existsSync(tmp));
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed; screenshots in ${shots}`);
process.exit(failed ? 1 : 0);
