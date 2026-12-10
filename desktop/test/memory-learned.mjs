// "Learned from your chats" (memory v2 slice 7c) in the REAL Electron app, off-screen, against a THROWAWAY chat store (:8311) whose whole data folder (MARGIN_DATA_DIR) is a
// temp folder, and this worktree's UI build (the built page is copied with the store address rewritten: helpers/page.mjs). The live store (:8124), llama-server (:8123),
// ~/.margin and ~/Library/Application Support/Margin* are never touched, and no model runs.
//
// Seeded by the store's OWN code (fixtures/consolidate_seed.py: MeConsolidation with scripted writers): me/notes.md and me/progress.md are written first (notes.md has CRLF, an
// accent and no final newline, so a byte-for-byte Undo is a real test), then run A (the local writer adds one line and proposes two that contradict what is there) and run B
// (an OUTSIDE writer, allowed by the saved choice, adds one more line).
//
// STATE, not page text: checks read data-testid / data-* and the files on disk. At 1440, 1024, 768 and 390: the Memory list has the Learned row with a shape and the words
// "To decide"; its screen shows the NEWEST run (B) with who wrote it as a word AND a shape (the outside writer says it left this computer), the added line, one Undo, and the two
// proposals as rows; the built-in job's page under Scheduled shows the same changes and the same Undo; no horizontal overflow, the right nav, 44px targets on touch widths, nothing
// expands in place. Then the actions, once, on disk: Undo B puts the file back to what run A wrote; "Keep what I have" changes no byte; "Use the new line" replaces the old line;
// Undo of that, then Undo of run A, restores the ORIGINAL bytes of me/notes.md exactly.
import { electron } from './helpers/launch.mjs';
import { pageFor } from './helpers/page.mjs';
import { navKind, navOk } from './helpers/nav.mjs';
import { setViewport } from './helpers/window.mjs';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const STORE = 'http://127.0.0.1:8311';
const UIPORT = 8312;
const UI = `http://127.0.0.1:${UIPORT}`;
const JOB = 'j-c0150d8e';
const dist = pageFor(STORE);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'memory-learned-'));
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const wait = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };
const sha = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

// ---- the data: the person's own notes first, then two runs made by the store's own code -----------------------------------------------------------------
fs.mkdirSync(path.join(tmp, 'me'), { recursive: true });
const ODD = Buffer.from('- Prefers short answers.\r\n- Café notes: no trailing newline');
fs.writeFileSync(path.join(tmp, 'me/notes.md'), ODD);
fs.writeFileSync(path.join(tmp, 'me/progress.md'), 'Maths level: comfortable to grade 3 and working on counting.\n');
const seeded = spawnSync('uv', ['run', '-q', 'python', path.join(dir, 'test/fixtures/consolidate_seed.py'), tmp], { cwd: storeDir, encoding: 'utf8' });
if (seeded.status !== 0) { console.log('FAIL seed', seeded.stderr); process.exit(1); }
const { runA, runB } = JSON.parse(seeded.stdout.trim().split('\n').pop());
const notesPath = path.join(tmp, 'me/notes.md');
const notes = () => fs.readFileSync(notesPath);
const record = (run) => JSON.parse(fs.readFileSync(path.join(tmp, 'me/history/consolidate', `${run}.json`), 'utf8'));
const afterA = record(runA).after.sha;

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

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE, MARGIN_DATA_DIR: tmp } });
try {
	check('0: the store seeded two runs: A wrote 1 line and proposed 2, B (outside writer) wrote 1; the file holds all three lines', record(runA).added.length === 1 && record(runA).proposals.length === 2 && record(runB).external === true && notes().toString('utf8').includes('Likes worked examples first.'));
	const page = await app.firstWindow();
	const size = (width, height) => setViewport(app, page, width, height, 500);
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const hash = () => page.evaluate(() => location.hash);
	const go = async (h) => { await page.evaluate((x) => { location.hash = x; location.reload(); }, h); };
	const tall = (locator) => locator.first().evaluate((e) => e.getBoundingClientRect().height >= 43.5);
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });

	for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [390, 844]]) {
		await size(width, height);
		const at = `@${width}`;
		const touch = width <= 768;

		// ---- the Memory list has one row for it, with a shape and the words ------------------------------------------------------------
		await go('#/memory');
		await page.getByTestId('memory-learned-row').waitFor({ timeout: 30000 });
		const row = page.getByTestId('memory-learned-row');
		check(`1${at}: Memory has ONE "Learned from your chats" row that says 1 line added (the newest run) and 2 to decide`, (await row.count()) === 1 && /1 line added/.test(await row.innerText()) && /2 to decide/.test(await row.innerText()));
		check(`1b${at}: its status is a word AND a shape (an icon beside "To decide")`, (await row.innerText()).includes('To decide') && (await row.locator('svg').count()) >= 2);
		check(`1c${at}: no horizontal overflow, the right nav is there`, (await noOverflow()) && navOk(await navKind(page), width));
		if (touch) check(`1d${at}: the row is at least 44px tall`, await tall(row.locator('[data-testid=row-open]')));

		// ---- its screen: the newest run, who wrote it, Undo, the two proposals ----------------------------------------------------------
		await row.locator('[data-testid=row-open]').click();
		await page.getByTestId('learned-run').waitFor({ timeout: 20000 });
		check(`2${at}: the screen shows the NEWEST run (B)`, (await page.getByTestId('learned-run').getAttribute('data-run')) === runB && (await page.getByTestId('learned-line').count()) === 1 && (await page.getByTestId('learned-line').innerText()).includes('worked examples'));
		const chip = page.getByTestId('learned-writer');
		check(`2b${at}: who wrote it is a word AND a shape: the outside writer says your notes left this computer (a cloud icon)`, (await chip.getAttribute('data-external')) === 'true' && (await chip.innerText()).includes('left this computer') && (await chip.innerText()).includes('Claude') && (await chip.locator('svg').count()) === 1);
		check(`2c${at}: one Undo, and the two proposals are rows under "To decide"`, (await page.getByTestId('learned-undo').count()) === 1 && (await page.getByTestId('learned-proposal-row').count()) === 2);
		check(`2d${at}: no horizontal overflow, nothing expands in place, the right nav is there`, (await noOverflow()) && (await page.locator('[data-testid=memory-learned] [aria-expanded]').count()) === 0 && navOk(await navKind(page), width));
		if (touch) check(`2e${at}: Undo and a proposal row are at least 44px tall`, (await tall(page.getByTestId('learned-undo'))) && (await tall(page.getByTestId('learned-proposal-row').first().locator('[data-testid=row-open]'))));

		// ---- the built-in job's page under Scheduled shows the same, with the same Undo (act where you are) -----------------------------
		await go(`#/scheduled/${JOB}`);
		await page.getByTestId('job-learned').waitFor({ timeout: 30000 });
		await page.getByTestId('learned-run').waitFor({ timeout: 20000 });
		check(`3${at}: the job's own page shows the same newest run, the same Undo and the same proposals`, (await page.locator('[data-testid=job-learned] [data-testid=learned-run]').getAttribute('data-run')) === runB && (await page.locator('[data-testid=job-learned] [data-testid=learned-undo]').count()) === 1 && (await page.locator('[data-testid=job-learned] [data-testid=learned-proposal-row]').count()) === 2);
		check(`3b${at}: no horizontal overflow, nothing expands, the right nav is there`, (await noOverflow()) && (await page.locator('[data-testid=job-learned] [aria-expanded]').count()) === 0 && navOk(await navKind(page), width));
		if (touch) check(`3c${at}: Undo is at least 44px tall`, await tall(page.locator('[data-testid=job-learned] [data-testid=learned-undo]')));
	}

	// ---- the actions, once, checked on disk (at the phone width) --------------------------------------------------------------------------
	await size(390, 844);
	const stateAfterB = notes();
	check('4: before any action me/notes.md holds the three lines (the original, A\'s, B\'s)', stateAfterB.length > ODD.length && stateAfterB.subarray(0, ODD.length).equals(ODD));

	await go(`#/scheduled/${JOB}`);
	await page.locator('[data-testid=job-learned] [data-testid=learned-undo]').waitFor({ timeout: 30000 });
	await page.locator('[data-testid=job-learned] [data-testid=learned-undo]').click();
	await wait(async () => (await page.locator('[data-testid=job-learned] [data-testid=learned-run]').getAttribute('data-run').catch(() => '')) === runA);
	check('5: Undo of run B, pressed on the Scheduled page, put me/notes.md back to what run A wrote (its sha-256), and the screen now shows run A with its own Undo', sha(notes()) === afterA && (await page.locator('[data-testid=job-learned] [data-testid=learned-run]').getAttribute('data-run')) === runA && record(runB).undone !== null);

	await go('#/memory/learned');
	await page.getByTestId('learned-proposal-row').first().waitFor({ timeout: 30000 });
	const rowFor = (word) => page.getByTestId('learned-proposal-row').filter({ hasText: word });
	await rowFor('grade 6').locator('[data-testid=row-open]').click();
	await page.getByTestId('memory-proposal').waitFor({ timeout: 20000 });
	const oldText = await page.getByTestId('proposal-old').innerText();
	const newText = await page.getByTestId('proposal-new').innerText();
	check('6: a proposal is ONE question: what you have (grade 3) and what a chat says (grade 6), two buttons, at least 44px', oldText.includes('grade 3') && newText.includes('grade 6') && (await page.getByTestId('proposal-use').count()) === 1 && (await page.getByTestId('proposal-keep').count()) === 1 && (await tall(page.getByTestId('proposal-use'))) && (await tall(page.getByTestId('proposal-keep'))) && (await noOverflow()));
	const beforeKeep = notes();
	await page.getByTestId('proposal-keep').click();
	await page.getByTestId('learned-run').waitFor({ timeout: 20000 });
	check('7: "Keep what I have" changed no byte of me/notes.md or me/progress.md, the proposal is marked kept on disk, and one proposal is left', notes().equals(beforeKeep) && fs.readFileSync(path.join(tmp, 'me/progress.md'), 'utf8').includes('grade 3') && record(runA).proposals.filter((p) => p.status === 'kept').length === 1 && (await page.getByTestId('learned-proposal-row').count()) === 1);

	await rowFor('long detailed').locator('[data-testid=row-open]').click();
	await page.getByTestId('proposal-use').waitFor({ timeout: 20000 });
	await page.getByTestId('proposal-use').click();
	await wait(async () => (await page.getByTestId('learned-run').getAttribute('data-kind').catch(() => '')) === 'proposal');
	const used = notes().toString('utf8');
	check('8: "Use the new line" wrote it and replaced the old line it contradicted (it was in notes.md); other lines stayed; the screen shows that change with its own Undo', used.includes('Prefers long detailed answers.') && !used.includes('Prefers short answers.') && used.includes('Wants to speak Spanish regularly.') && (await page.getByTestId('learned-undo').count()) === 1);

	await page.getByTestId('learned-undo').click();
	await wait(async () => (await page.getByTestId('learned-run').getAttribute('data-run').catch(() => '')) === runA);
	check('9: Undo of that change brought the old line back: me/notes.md is what run A wrote again (sha-256)', sha(notes()) === afterA);

	await page.getByTestId('learned-undo').click();
	await page.getByTestId('learned-undone').waitFor({ timeout: 20000 });
	check('10: Undo of run A restored me/notes.md to the ORIGINAL bytes, byte for byte (CRLF, accent and no final newline included); the screen says Undone', notes().equals(ODD) && (await page.getByTestId('learned-undone').count()) === 1);
	check('11: the old content was kept by the versions code at every write (me/.versions/notes.md has the original as version 1)', fs.readFileSync(path.join(tmp, 'me/.versions/notes.md/v0001')).equals(ODD));

	await go(`#/memory/learned/proposal/${runA}/p1`);
	await page.getByTestId('memory-proposal-gone').waitFor({ timeout: 20000 });
	check('12: a proposal that was answered (or whose run was undone) says so and has no buttons', (await page.getByTestId('proposal-use').count()) === 0 && (await noOverflow()));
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
