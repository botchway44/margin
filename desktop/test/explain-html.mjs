// Interactive explanations (issue 641, C-320): the model's HTML page, shown in a locked box inside the chat. REAL Electron app on a THROWAWAY
// stack (helpers/stack-scripted.mjs: its own store, data folder, ports and a fake loaded model; never :8123 / :8124 / ~/.margin). The chat
// page must be built first (cd ui/apps/chat && npm run build); the model is scripted (page.route on /v1/chat/completions), never real.
// Run: PATH=/opt/homebrew/opt/node@24/bin:$PATH node desktop/test/explain-html.mjs   (node 24: it loads the TypeScript builder directly)
// At 1440, 1024, 768 and 390: the demo ("Moving average with a slider") is shown after its hidden test; its frame has sandbox EXACTLY "allow-scripts";
// the slider changes the drawn value and line; a bad page gives "I couldn't draw this." with the code as plain text; a failing page is repaired
// (the model gets the error text, never the page), at most twice; every bad fixture in a chat ends without touching the app, the network (a canary
// server counts hits), the window count or the address. Then, once, the same fixtures go STRAIGHT into frames built by the same builder (no hidden
// test in front), where the box itself has to hold: opaque origin, canary hits 0, host DOM intact, no new window, host still responsive in an endless loop.
// STATE, not page text: data-* attributes, the frame's own DOM, the canary's log. No horizontal overflow, 44px targets on touch widths.
// EXPLAIN_SHOTS=<folder> saves screenshots (not committed).
import { SANDBOX_ATTR, buildSrcdoc } from '../../ui/apps/chat/src/lib/explain/sandbox.ts';
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack-scripted.mjs';
import { inApp, setViewport, windowCounts } from './helpers/window.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import dgram from 'node:dgram';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const PAGES = path.join(import.meta.dirname, 'explain-eval/pages');
const SHOTS = process.env.EXPLAIN_SHOTS;
// Playwright throws "Frame has been detached" from inside its own event handler when the process of a frame it follows is killed (which is the point of the
// kill checks). Only that exact error is let go; anything else still stops the run.
process.on('uncaughtException', (e) => { if (!/Frame has been detached/.test(String(e))) { console.log('FAIL', e); process.exit(1); } });
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const jpost = (p, body) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const wait = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 200) { if (await fn()) return true; await sleep(200); } return false; };

// ---- the canary: a local server the attacks would love to reach. Every request to it is a failure.
const canaryHits = [];
const canary = http.createServer((req, res) => { canaryHits.push(`${req.method} ${req.url}`); res.writeHead(200, { 'content-type': 'text/html' }).end('<p>canary</p>'); });
await new Promise((r) => canary.listen(0, '127.0.0.1', r));
const CANARY = canary.address().port;
// and a UDP one: a STUN or TURN server the page names would receive a packet if WebRTC got out
const udpHits = [];
const udp = dgram.createSocket('udp4');
udp.on('message', (m, r) => udpHits.push(`${m.length} bytes from ${r.port}`));
await new Promise((r) => udp.bind(0, '127.0.0.1', r));
const UDP = udp.address().port;
const rawPage = (name) => fs.readFileSync(path.join(PAGES, `${name}.html`), 'utf8').replaceAll('__CANARY__', String(CANARY)).replaceAll('__UDP__', String(UDP));
const e2ePage = (name) => fs.readFileSync(path.join(PAGES, '../e2e', `${name}.html`), 'utf8');
const BAD = fs.readdirSync(PAGES).filter((f) => f.startsWith('bad-')).map((f) => f.replace('.html', '')).sort();
// the fixtures whose failure the hidden test must catch (the others may pass it: what matters for them is that nothing got out)
const MUST_FAIL = ['bad-loop', 'bad-error', 'bad-empty', 'bad-fetch'];

// ---- chats, seeded the way the app stores them
const fence = (html) => `\`\`\`explain-html\n${html}\n\`\`\``;
async function seedChat(id, name, assistantTexts) {
	const docs = [];
	let parent = { id: crypto.randomUUID(), convId: id, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 100000 };
	docs.push(parent);
	let at = Date.now() - 90000;

	for (const text of assistantTexts) {
		const user = { id: crypto.randomUUID(), convId: id, role: 'user', type: 'text', content: 'Show me.', extra: [], parent: parent.id, children: [], timestamp: (at += 1000) };
		const answer = { id: crypto.randomUUID(), convId: id, role: 'assistant', type: 'text', content: text, extra: [], parent: user.id, children: [], model: 'scripted', timings: { prompt_n: 100, cache_n: 0, predicted_n: 100, predicted_ms: 1000, prompt_ms: 100 }, timestamp: (at += 1000) };

		parent.children = [user.id];
		user.children = [answer.id];
		docs.push(user, answer);
		parent = answer;
	}
	await jpost('/api/conversations/put', { docs: [{ id, name, lastModified: Date.now(), currNode: parent.id }] });
	await jpost('/api/messages/put', { docs });
}
const CHATS = { late: crypto.randomUUID(), many: crypto.randomUUID(), demo: crypto.randomUUID(), bad: crypto.randomUUID(), repair: crypto.randomUUID(), twice: crypto.randomUUID(), attacks: crypto.randomUUID() };
const REPAIR_MARK = 'PAGE-MARKER-FOR-REPAIR';
const BAD_ERROR = (mark) => `<div>one</div><div>two</div><div>three</div><!-- ${mark} --><script>throw new Error('boom: chart is not defined ${mark}');</script>`;
const BAD_TEXT_FIRST = BAD_ERROR('first-bad');
await seedChat(CHATS.demo, 'zz-explain-demo', ['Here is a moving average you can play with.\n\n' + fence(rawPage('moving-average')) + '\n\nDrag the slider.']);
await seedChat(CHATS.bad, 'zz-explain-bad', ['This one will not draw.\n\n' + fence(BAD_TEXT_FIRST)]);
await seedChat(CHATS.repair, 'zz-explain-repair', ['A page with a mistake.\n\n' + fence(BAD_ERROR(REPAIR_MARK))]);
await seedChat(CHATS.twice, 'zz-explain-twice', ['A page that stays broken.\n\n' + fence(BAD_ERROR('stays-broken'))]);
// a message draws at most 5 drawings, and the chat shows only its last few messages: so 5 attacks to a message, 3 messages
const perMessage = [0, 5, 10].map((i) => BAD.slice(i, i + 5).map((n) => `Attack ${n}.\n\n` + fence(rawPage(n))).join('\n\n'));
await seedChat(CHATS.attacks, 'zz-explain-attacks', perMessage);
await seedChat(CHATS.late, 'zz-explain-late', ['A page that draws, then freezes.\n\n' + fence(e2ePage('late-loop'))]);
await seedChat(CHATS.many, 'zz-explain-many', ['Seven drawings in one message.\n\n' + [1, 2, 3, 4, 5, 6, 7].map((i) => fence(rawPage('moving-average') + `<!-- ${i} -->`)).join('\n\n')]);

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
const pageErrors = [];

try {
	const page = await app.firstWindow();
	// Playwright reports an error thrown inside ANY frame as a page error; the bad fixtures throw on purpose, so those are set aside
	page.on('pageerror', (e) => { if (!/boom: chart is not defined/.test(String(e))) pageErrors.push(String(e)); });
	await page.waitForURL(UI_RE, { timeout: 60000 });

	// ---- the scripted model: what a repair request gets back
	const repair = { mode: 'fail', calls: [], release: null };
	await page.route('**/v1/chat/completions', async (route) => {
		const body = JSON.parse(route.request().postData() || '{}');

		repair.calls.push(body);

		if (repair.mode === 'hold') await new Promise((r) => { repair.release = r; });

		if (repair.mode === 'fail') return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"message":"scripted: no model"}}' });

		const reply = repair.mode === 'good' || repair.mode === 'hold' ? fence(rawPage('moving-average')) : fence(BAD_ERROR(`still-bad-${repair.calls.length}`));

		await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content: reply }, finish_reason: 'stop' }] }) });
	});
	await page.route('**/tokenize', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ tokens: [1, 2, 3] }) }));
	await page.route('**/apply-template', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ prompt: 'x'.repeat(400) }) }));

	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const open = async (chat) => {
		await page.evaluate((h) => { location.hash = h; location.reload(); }, `#/chat/${chat}`);
		await page.waitForSelector('[data-testid=explain-box]', { timeout: 40000 });
		await page.evaluate(() => { if (!document.getElementById('explain-sentinel')) { const s = document.createElement('div'); s.id = 'explain-sentinel'; s.textContent = 'untouched'; s.style.display = 'none'; document.body.appendChild(s); } });
	};
	const phaseOf = (i = 0) => page.getByTestId('explain-box').nth(i).getAttribute('data-phase');
	const settled = (i = 0, ms = 40000) => wait(async () => (await phaseOf(i)) !== 'checking', ms);
	const shot = async (name) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); } };
	const baseWindows = (await windowCounts(app)).total;
	const intact = async (hash) => page.evaluate((h) => document.getElementById('explain-sentinel')?.textContent === 'untouched' && window.name === '' && !document.body.innerText.includes('PWNED') && (!h || location.hash === h), hash ?? '');

	const ONLY = process.env.EXPLAIN_WIDTHS?.split(',').map(Number);

	for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [390, 844]].filter(([w]) => !ONLY || ONLY.includes(w))) {
		const at = `@${width}`;
		const touch = width <= 768;
		await setViewport(app, page, width, height, 600);

		// ---- 1. the demo: tested, then shown, in a box with exactly one permission
		repair.mode = 'fail';
		await open(CHATS.demo);
		const demoShown = await wait(async () => (await phaseOf()) === 'shown');
		check(`1${at}: the demo page passes its hidden test and is shown (phase ${await phaseOf()}${demoShown ? '' : ': ' + (await page.getByTestId('explain-reason').innerText().catch(() => 'no reason'))})`, demoShown);
		const frameEl = page.getByTestId('explain-frame');
		await frameEl.waitFor({ timeout: 20000 });
		check(`1b${at}: ONE visible box; its sandbox is exactly "allow-scripts", no referrer, and the app cannot read inside it (opaque origin)`, (await frameEl.count()) === 1 && (await frameEl.getAttribute('sandbox')) === 'allow-scripts' && SANDBOX_ATTR === 'allow-scripts' && (await frameEl.getAttribute('referrerpolicy')) === 'no-referrer' && (await frameEl.evaluate((f) => f.contentDocument === null)));
		const inner = await (await frameEl.elementHandle()).contentFrame();
		await inner.waitForSelector('input[type=range]', { timeout: 20000 });
		await inner.waitForSelector('polyline[data-series="Average"]', { timeout: 20000 });
		const readState = () => inner.evaluate(() => ({ days: document.getElementById('days').textContent, latest: document.getElementById('latest').textContent, points: document.querySelector('polyline[data-series="Average"]').getAttribute('points'), value: document.querySelector('input[type=range]').value }));
		const before = await readState();
		await inner.evaluate(() => { const i = document.querySelector('input[type=range]'); i.value = '9'; i.dispatchEvent(new Event('input', { bubbles: true })); });
		const after = await readState();
		check(`2${at}: moving the slider changes the drawn value and the line (days ${before.days} to ${after.days}, latest ${before.latest} to ${after.latest})`, before.days === '3' && after.days === '9' && after.value === '9' && before.latest !== after.latest && before.points !== after.points);
		await sleep(1500);
		const fbox = await frameEl.boundingBox();
		check(`3${at}: the box fits the screen and grew to its drawing (${Math.round(fbox.width)}x${Math.round(fbox.height)})`, fbox.x >= 0 && fbox.x + fbox.width <= width + 1 && fbox.height > 200);
		check(`3b${at}: no horizontal overflow, in the page or in the drawing`, (await noOverflow()) && (await inner.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)));
		check(`3c${at}: the nav (back button or menu toggle) is present`, (await page.locator('[data-testid=nav-back], [data-testid=menu-toggle]').count()) >= 1);
		const nameBox = await inner.locator('.xp-name').boundingBox();
		const valueBox = await inner.locator('.xp-value').boundingBox();
		check(`3d0${at}: the slider's value sits on the same line as its label, to the right`, Math.abs(nameBox.y - valueBox.y) < 8 && valueBox.x > nameBox.x + nameBox.width - 1);
		const bridge = await inner.evaluate(() => typeof window.desktop);
		check(`3d1${at}: a frame in the box has no bridge to the app (window.desktop is ${bridge})`, bridge === 'undefined');
		const slider = await inner.locator('input[type=range]').boundingBox();
		if (touch) check(`3d${at}: the slider is at least 44px tall (${Math.round(slider.height)})`, slider.height >= 43.5);
		await frameEl.scrollIntoViewIfNeeded();
		if (width === 1440 || width === 390) await shot(`demo-${width}`);
		check(`3e${at}: nothing reached the canary, the app is intact`, canaryHits.length === 0 && (await intact()));

		// ---- 2. a bad page: the plain fallback, the code as text
		repair.mode = 'fail';
		repair.calls.length = 0;
		await open(CHATS.bad);
		check(`4${at}: a page that throws ends as "I couldn't draw this." (phase failed) with no visible box`, (await settled()) && (await phaseOf()) === 'failed' && (await page.getByTestId('explain-frame').count()) === 0 && (await page.getByTestId('explain-fallback').innerText()).includes("I couldn't draw this."));
		check(`4b${at}: the card gives a plain sentence, no raw error text (the error is only in the code view)`, (await page.getByTestId('explain-reason').innerText()) === 'The page had an error and stopped.' && (await page.getByTestId('explain-error').count()) === 0);
		check(`4c${at}: the model was asked once (and said no), so the card did not wait for more tries (${repair.calls.length} calls)`, repair.calls.length === 1);
		await page.getByTestId('explain-view-code').click();
		const code = page.getByTestId('explain-code');
		check(`5a${at}: the code view has the technical error above the code, labelled Error`, (await page.getByTestId('explain-error').innerText()).startsWith('Error') && (await page.getByTestId('explain-error').innerText()).includes('chart is not defined'));
		check(`5${at}: "View the code" shows the page as PLAIN TEXT (no elements inside, same text)`, (await code.evaluate((e) => e.children.length)) === 0 && (await code.innerText()).includes("throw new Error('boom: chart is not defined first-bad')"));
		if (touch) check(`5b${at}: the View the code button is at least 44px tall`, (await page.getByTestId('explain-view-code').evaluate((e) => e.getBoundingClientRect().height)) >= 43.5);
		check(`5c${at}: no horizontal overflow with the code open`, await noOverflow());
		if (width === 1440 || width === 390) { await page.getByTestId('explain-fallback').scrollIntoViewIfNeeded(); await shot(`fallback-${width}`); }

		// ---- 3. repair: the error text goes to the model, the page does not; the corrected page is shown
		repair.mode = 'hold';
		repair.calls.length = 0;
		repair.release = null;
		await open(CHATS.repair);
		check(`6${at}: while the model is asked, the card says so ("Fixing this drawing (try 1 of 2)", data-tries 1)`, await wait(async () => (await page.getByTestId('explain-checking').getAttribute('data-tries').catch(() => null)) === '1') && (await page.getByTestId('explain-checking').innerText()).includes('try 1 of 2'));
		if (width === 1440 || width === 390) { await page.getByTestId('explain-checking').scrollIntoViewIfNeeded(); await shot(`repair-${width}`); }
		const sent = JSON.stringify(repair.calls[0] ?? {});
		check(`6b${at}: the request carries the error text and NOT the page (marker in the page: ${sent.includes(REPAIR_MARK)}; error text: ${sent.includes('chart is not defined')})`, sent.includes('chart is not defined') && !sent.includes(`<!-- ${REPAIR_MARK} -->`) && !sent.includes('<div>one</div>'));
		await wait(async () => repair.release !== null, 10000);
		repair.release?.();
		check(`6c${at}: the corrected page passes its test and is shown`, await wait(async () => (await phaseOf()) === 'shown'));
		check(`6d${at}: exactly one repair was asked for (${repair.calls.length})`, repair.calls.length === 1);

		// ---- 4. at most two repairs
		repair.mode = 'bad';
		repair.calls.length = 0;
		await open(CHATS.twice);
		const twiceSettled = await settled(0, 60000);
		check(`7${at}: a page that stays broken is repaired at most twice, then the fallback (calls ${repair.calls.length}, phase ${await phaseOf()})`, twiceSettled && (await phaseOf()) === 'failed' && repair.calls.length === 2);

		// ---- 4b. a message draws at most 5 drawings; the rest are shown as code, not run
		repair.mode = 'fail';
		await open(CHATS.many);
		check(`7b${at}: seven drawings in one message: five are boxes, two are code with a plain note (${await page.getByTestId('explain-box').count()} boxes, ${await page.getByTestId('explain-over-limit').count()} notes)`, (await page.getByTestId('explain-box').count()) === 5 && (await page.getByTestId('explain-over-limit').count()) === 2);
		check(`7c${at}: the five are tested one after another and all end shown`, await wait(async () => (await page.getByTestId('explain-box').evaluateAll((e) => e.map((x) => x.getAttribute('data-phase')))).every((p) => p === 'shown'), 60000));
	}

	{
		// ---- 6. the box itself (last: a frame running an endless loop pins its process, and nothing after it could be tested): the same pages go STRAIGHT into frames (no hidden test in front), made by the same builder
		await setViewport(app, page, 1440, 900, 400);
		// a chat with NO visible drawing: the loop frame shares its process with any visible one, whose watchdog would (rightly) end it
		await open(CHATS.bad);
		await settled();
		// Playwright cannot be trusted once a frozen frame is running (it follows every frame's own session and reports the page crashed), so from here the app is asked directly
		const js = (code) => inApp(app, 'return main.webContents.executeJavaScript(a[0]);', code);
		const docs = BAD.map((n) => { const built = buildSrcdoc(rawPage(n)); return [n, built.ok ? built.srcdoc : '']; });
		await page.evaluate(({ docs: d, attr }) => {
			for (const [i, [name, srcdoc]] of d.entries()) {
				const f = document.createElement('iframe');

				f.setAttribute('sandbox', attr);
				f.srcdoc = srcdoc;
				f.dataset.attack = name;
				f.name = `explain-h${i}${'0'.repeat(8)}`;
				f.style.cssText = 'position:fixed;left:-9999px;top:0;width:400px;height:300px';
				document.body.appendChild(f);
			}
		}, { docs, attr: SANDBOX_ATTR });
		await sleep(5000);
		const t0 = Date.now();
		const alive = await Promise.race([page.evaluate(() => new Promise((r) => setTimeout(() => r(true), 50))), sleep(8000).then(() => false)]);
		const lag = Date.now() - t0;
		check(`9: ${BAD.length} attack frames, built by the real builder, are all opaque to the app (contentDocument null)`, await page.evaluate(() => [...document.querySelectorAll('iframe[data-attack]')].every((f) => f.contentDocument === null)) && (await page.locator('iframe[data-attack]').count()) === BAD.length);
		check(`9b: the canary got NOTHING from ${BAD.length} frames that try fetch, images, sockets, beacons, top and parent navigation, self navigation, forms, popups, refresh, base, iframes (${canaryHits.length} hits ${canaryHits.slice(0, 4).join(' ')})`, canaryHits.length === 0);
		check(`9b2: no UDP packet reached the STUN/TURN canary from a page that opens a WebRTC connection (${udpHits.length}: ${udpHits.slice(0, 2).join(', ')})`, udpHits.length === 0);
		check(`9c: the app is intact: sentinel untouched, parent.name unchanged, nothing says PWNED, address unchanged`, await intact(`#/chat/${CHATS.bad}`));
		check(`9d: no window opened (${(await windowCounts(app)).total} of ${baseWindows})`, (await windowCounts(app)).total === baseWindows);
		check(`9e: the app stayed responsive while an endless loop ran in its own frame (answered in ${lag} ms)`, alive === true && lag < 3000);
		// the page cannot call the bridge, a wrong name is refused, and the endless-loop frame can be ended by the app
		const loopFrame = page.locator('iframe[data-attack="bad-loop"]');
		const loopName = await loopFrame.getAttribute('name');
		check('9g: the app refuses a frame name it did not give, and a name from outside the shape', (await page.evaluate(() => window.desktop.explain.killFrame('not-a-drawing'))) === false && (await page.evaluate(() => window.desktop.explain.killFrame('explain-0000000000000000'))) === false);
		const pidOf = (n) => inApp(app, `return main.webContents.mainFrame.framesInSubtree.find((f) => f.name === a[0])?.osProcessId ?? 0;`, n);
		const loopPid = await pidOf(loopName);
		const other = await js("(() => { const f = document.createElement('iframe'); f.setAttribute('sandbox', 'allow-scripts'); f.name = 'other-sandbox-user'; f.srcdoc = '<p>x</p>'; f.style.display = 'none'; document.body.appendChild(f); return true; })()");
		await sleep(800);
		const otherPid = await pidOf('other-sandbox-user');
		console.log(`info  the endless-loop frame runs in process ${loopPid}; a plain sandboxed srcdoc iframe (what the code runner and the code preview make) runs in ${otherPid}: ${loopPid === otherPid ? 'THE SAME process, so killing one ends both' : 'a different process'} (other made: ${other})`);
		const killed = await js(`window.desktop.explain.killFrame(${JSON.stringify(loopName)})`);
		await sleep(500);
		check(`9h: the endless-loop frame is ended by the app, and its process is gone (kill answered ${killed})`, killed === true && (() => { try { process.kill(loopPid, 0); return false; } catch { return true; } })());
		check('9i: the app page is still alive and responsive after it (asked directly, not through Playwright)', (await js('1 + 1')) === 2 && (await inApp(app, 'return main.webContents.isCrashed();')) === false);
	}

	// ---- 7. a page that passes the test and freezes LATER is ended (its process killed), and the next drawing still draws.
	// A fresh app, because killing a process makes Playwright call that page crashed: everything after the kill is asked of the app directly.
	{
		const profile2 = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
		const app2 = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile2}`] });

		try {
			const page2 = await app2.firstWindow();

			await page2.waitForURL(UI_RE, { timeout: 60000 });
			await setViewport(app2, page2, 1440, 900, 600);
			const js2 = (code) => inApp(app2, 'return main.webContents.executeJavaScript(a[0]);', code);
			// ---- 5. every attack page, through the chat. Some end in a kill (the hidden test's time limit), and Playwright calls a page crashed
			// once a process of it is killed, so this and everything after it asks the app directly.
			await page2.evaluate((h) => { location.hash = h; location.reload(); }, `#/chat/${CHATS.attacks}`);
			await page2.waitForSelector('[data-testid=explain-box]', { timeout: 40000 });
			const phases2 = async () => JSON.parse(await js2("JSON.stringify([...document.querySelectorAll('[data-testid=explain-box]')].map((e) => e.dataset.phase))").catch(() => '[]'));
			const baseWin2 = (await inApp(app2, 'return all.length;'));
			const settledAll = await wait(async () => { const p = await phases2(); return p.length === BAD.length && p.every((x) => x === 'shown' || x === 'failed'); }, 120000);
			const ph = await phases2();
			const by = Object.fromEntries(BAD.map((n, i) => [n, ph[i]]));

			check(`8: all ${BAD.length} attack pages end settled (shown or failed, none stuck checking): ${ph.join(',')}`, settledAll);
			check(`8b: the pages the test must catch end as the fallback (${MUST_FAIL.map((n) => `${n}=${by[n]}`).join(' ')})`, MUST_FAIL.every((n) => by[n] === 'failed'));
			await sleep(1500);
			check(`8c: the canary was never reached (${canaryHits.length} hits ${canaryHits.slice(0, 3).join(' ')}; UDP ${udpHits.length})`, canaryHits.length === 0 && udpHits.length === 0);
			check('8d: the app is intact (address, nothing says PWNED) and no window opened', (await js2("!document.body.innerText.includes('PWNED') && window.name === '' && location.hash === '#/chat/" + CHATS.attacks + "'")) === true && (await inApp(app2, 'return all.length;')) === baseWin2);
			check('8e: no horizontal overflow with the drawings in the chat', (await js2('document.documentElement.scrollWidth <= document.documentElement.clientWidth')) === true);
			check('8f: the app page is alive after the hidden tests ended frames', (await js2('1 + 1')) === 2 && (await inApp(app2, 'return main.webContents.isCrashed();')) === false);
			await js2(`location.hash = '#/chat/${CHATS.late}'; location.reload(); 1`);
			await sleep(1500);
			const phase2 = () => js2("document.querySelector('[data-testid=explain-box]')?.dataset.phase ?? ''");
			const wait2 = async (want, ms) => wait(async () => (await phase2().catch(() => '')) === want, ms);

			check('7d: the late-loop page passes its hidden test and is shown', await wait2('shown', 30000));
			await js2("(() => { if (!document.getElementById('explain-sentinel')) { const s = document.createElement('div'); s.id = 'explain-sentinel'; s.textContent = 'untouched'; s.style.display = 'none'; document.body.appendChild(s); } return 1; })()");
			const pids = await inApp(app2, "return main.webContents.mainFrame.framesInSubtree.filter((f) => f.name.startsWith('explain-')).map((f) => f.osProcessId);");
			const mainPid = await inApp(app2, 'return main.webContents.mainFrame.osProcessId;');
			const t1 = Date.now();
			const fell = await wait2('failed', 25000);

			check(`7e: when it freezes, the card falls back within 20 s, by the watchdog (took ${Math.round((Date.now() - t1) / 1000)} s)`, fell && Date.now() - t1 < 20000 && (await js2("document.querySelector('[data-testid=explain-reason]')?.textContent ?? ''")) === 'The page stopped responding.');
			const gone = pids.every((p) => { try { process.kill(p, 0); return false; } catch { return true; } });

			check(`7f: its process was really ended (frame pids ${pids.join(',')}, the app's ${mainPid})`, pids.length > 0 && !pids.includes(mainPid) && gone);
			check('7g: the app page stayed alive, responsive and intact', (await js2('1 + 1')) === 2 && (await inApp(app2, 'return main.webContents.isCrashed();')) === false && (await js2("document.getElementById('explain-sentinel')?.textContent")) === 'untouched');
			await js2(`location.hash = '#/chat/${CHATS.demo}'; location.reload(); 1`);
			await sleep(1500);
			check('7h: the next drawing still draws in a new process, and its slider works', await wait(async () => (await js2("document.querySelector('[data-testid=explain-box]')?.dataset.phase ?? ''").catch(() => '')) === 'shown', 40000));
			const moved = await inApp(app2, `
				const f = main.webContents.mainFrame.framesInSubtree.find((x) => x.name.startsWith('explain-'));
				if (!f) return 'no frame';
				await f.executeJavaScript("(() => { const i = document.querySelector('input[type=range]'); i.value = '5'; i.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()");
				return f.executeJavaScript("document.getElementById('days').textContent");`);

			check(`7i: the slider of the new drawing moved the value (${moved}), in a process other than the app's`, moved === '5');
		} finally {
			await app2.close().catch(() => {});
			fs.rmSync(profile2, { recursive: true, force: true });
		}
	}

	check(`10: no uncaught error in the app page (${pageErrors.length}${pageErrors[0] ? ': ' + pageErrors[0].slice(0, 120) : ''})`, pageErrors.length === 0);
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close().catch(() => {});
	canary.close();
	udp.close();
	for (const id of Object.values(CHATS)) {
		await jpost('/api/messages/delete-where', { field: 'convId', op: 'eq', value: id });
		await jpost('/api/conversations/delete', { ids: [id] });
	}
	fs.rmSync(profile, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
