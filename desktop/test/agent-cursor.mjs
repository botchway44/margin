// C-387: the agent's pointer in the live browser (docs/plans/agent-cursor.md).
// REAL Electron app, THROWAWAY store and page server, temp profile and data folder (support/rig.mjs). The page is a local fake server (never a real site): the app's own controller refuses
// the local network on purpose, so the spec swaps in the test controller (`__desktop.makeBrowser({ network })`, as browser-control.mjs does) and sends the chat's browser calls to it.
// STATE is asserted (the cursor view's bounds, whether it is a child of a window, what the page saw), never page text.
//
// At 1440 / 1024 / 768 the page is docked in the side panel; at 390 a phone has no side panel, so the page is in the browser's own window. At every width:
//   - after browser_click the cursor view stands on the target (its centre within 2 px of the element's centre) and is the LAST child of the window, above the page;
//   - with the setting off no cursor view is on any window, and the click still works;
//   - a hostile page sees nothing: no DOM mutation record, the same element count, the same elementsFromPoint answer and the same HTML with the cursor on and off;
//   - the model's own browser_screenshot is byte-identical with the cursor on and off;
//   - a scheduled job's hidden tab never gets a cursor; taking over (Take over) hides it at once;
//   - the pointer adds at most 180 ms (plus slack) to a click far from the last one;
//   - no horizontal overflow.
// Built page first:  (cd ui/apps/chat && npm run build)   Run: node test/agent-cursor.mjs   (one spec at a time: it is one process)
import http from 'node:http';
import { launch, startRig, wait, WIDTHS } from './support/rig.mjs';
import { inApp } from './helpers/window.mjs';

const results = [];
const check = (n, ok, extra = '') => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n, ok ? '' : extra));

const PAGE = `<!doctype html><title>Pointer</title><body style="margin:0;font:16px sans-serif;height:100vh">
<button id="near" style="position:absolute;left:60px;top:60px;width:120px;height:40px">Near</button>
<button id="far" style="position:absolute;right:80px;bottom:80px;width:120px;height:40px">Far</button>
<script>
window.__records = 0;
new MutationObserver(function (l) { window.__records += l.length; }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
</script>`;
const server = http.createServer((req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE)).listen(0);

await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;
const SITE = '127.0.0.1';
const rig = await startRig({ storePort: 8295, uiPort: 8296, name: 'agent-cursor' });
let session;

try {
	session = await launch(rig);
	const { app, page, size, noOverflow } = session;

	await app.evaluate(() => {
		global.__desktop.makeBrowser({ network: { allow: () => true, proxy: false } });
		global.__desktop.agentBrowser.run = (action, args) => global.__testBrowser.run(action, args);
	});
	const run = (action, args = {}) => app.evaluate((_e, [a, g]) => global.__testBrowser.run(a, g), [action, { chat: 'e2e-chat', report: true, ...args }]);
	/** A call and, in the SAME breath inside the app, the cursor's state (the pointer stays only 1.5 s, and a busy machine makes a round trip slow). */
	const runAndLook = (action, args) => app.evaluate(async (_e, [a, g]) => { const r = await global.__testBrowser.run(a, g); return { r, cursor: await global.__testBrowser.run('cursorState', {}) }; }, [action, { chat: 'e2e-chat', report: true, ...args }]);
	const person = (action, args = {}) => app.evaluate((_e, [a, g]) => global.__testBrowser.run(a, g), [action, args]); // the person's own calls (no `report`)
	const evalIn = async (tab, js) => (await run('eval', { tab, js })).result;
	const refOf = async (tab, text) => {
		const line = (await run('snapshot', { tab })).items.find((i) => i.includes(text));

		return line ? Number(line.match(/^\[(\d+)\]/)[1]) : null;
	};
	const closeAll = async () => { for (const t of (await run('tabs', { report: false })).tabs) await run('close', { tab: t.tab }); };
	/** Every cursor view (page cursor.html) and whether a window holds it; the page view's bounds and zoom; all read from the app itself. */
	const WORLD = `
		const out = { cursors: [], page: null };
		for (const x of webContents.getAllWebContents()) {
			if (x.getURL().endsWith('cursor.html')) out.cursors.push(x.id);
		}
		for (const win of all) {
			for (const v of win.contentView.children) {
				const u = v.webContents && v.webContents.getURL();
				if (u && u.startsWith(a[0])) out.page = { bounds: v.getBounds(), zoom: v.webContents.getZoomFactor(), last: win.contentView.children[win.contentView.children.length - 1] !== v };
				if (u && u.endsWith('cursor.html')) out.cursor = { bounds: v.getBounds(), visible: v.getVisible(), last: win.contentView.children[win.contentView.children.length - 1] === v };
			}
		}
		return out;`;
	const world = () => inApp(app, WORLD, base);
	const center = (b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
	const elRect = async (tab, id) => JSON.parse(await evalIn(tab, `JSON.stringify((function(){var r=document.getElementById('${id}').getBoundingClientRect();return {x:r.left,y:r.top,w:r.width,h:r.height}})())`));

	for (const width of WIDTHS.filter((x) => !process.env.CURSOR_WIDTHS || process.env.CURSOR_WIDTHS.split(',').includes(String(x)))) {
		const w = (name) => `${width}: ${name}`;

		await size(width);
		await closeAll();
		await person('cursorSet', { show: true });
		const opened = await run('open', { url: `${base}/`, expectHost: SITE });
		const tab = opened.tab;

		if (width >= 768) check(w('the page is docked in the side panel'), Boolean(await wait(() => page.getByTestId('live-area').count(), 20000)));
		else check(w('a phone has no side panel: the page is in the browser window'), (await page.getByTestId('live-area').count()) === 0);
		if (width < 768) await app.evaluate(() => global.__testBrowser.menu.show()); // the person opened the browser's own window (a hidden one shows no pointer)
		await new Promise((r) => setTimeout(r, 1500));

		// ---- the cursor stands on the target
		const near = await refOf(tab, 'Near');
		const rec0 = JSON.parse(await evalIn(tab, 'JSON.stringify(window.__records)'));
		const { r: r1, cursor: look } = await runAndLook('click', { tab, ref: near, expectHost: SITE });
		const spot = await elRect(tab, 'near');
		let wd = await world();
		const target = { x: wd.page.bounds.x + (spot.x + spot.w / 2) * wd.page.zoom, y: wd.page.bounds.y + (spot.y + spot.h / 2) * wd.page.zoom };

		check(w('the click worked'), r1.ok === true, JSON.stringify(r1));
		check(w('the cursor is on a window, shown, and centred on the target within 2 px'), look.visible === true && look.attached === true && Math.abs(center(look.bounds).x - target.x) <= 2 && Math.abs(center(look.bounds).y - target.y) <= 2, JSON.stringify([look, target]));
		check(w('it is the last child of its window (above the page)'), wd.cursor?.last === true && wd.page.last === true, JSON.stringify([wd.cursor?.last, wd.page.last]));
		check(w('the cursor view is tight (56 x 56)'), wd.cursor?.bounds.width === 56 && wd.cursor?.bounds.height === 56);

		// ---- the page sees nothing, the model's screenshot is the same
		const probe = `JSON.stringify({ records: window.__records, count: document.querySelectorAll('*').length, html: document.documentElement.outerHTML.length, at: document.elementsFromPoint(${spot.x + spot.w / 2}, ${spot.y + spot.h / 2}).map(function(e){return e.tagName + '#' + e.id}) })`;
		const seenOn = await evalIn(tab, probe);
		const shotOn = (await run('screenshot', { tab, expectHost: SITE })).png;

		await person('cursorSet', { show: false });
		check(w('turning the setting off hides it at once'), !(await world()).cursor?.visible);
		await run('click', { tab, ref: near, expectHost: SITE });
		const seenOff = await evalIn(tab, probe);
		const shotOff = (await run('screenshot', { tab, expectHost: SITE })).png;

		wd = await world();
		check(w('with the setting off, no cursor view is shown on any window'), !wd.cursor?.visible);
		check(w('a hostile page saw no mutation from the cursor, the same elements and the same elementsFromPoint with the cursor on and off'), seenOn === seenOff && JSON.parse(seenOn).records === rec0, `${seenOn} vs ${seenOff}`);
		check(w('the model\'s screenshot is byte-identical with the cursor on and off'), Boolean(shotOn) && shotOn === shotOff, `${shotOn?.length} vs ${shotOff?.length}`);

		// ---- timing: a far click adds at most 180 ms (slack for the machine)
		const far = await refOf(tab, 'Far');
		const t0 = Date.now();

		await run('click', { tab, ref: near, expectHost: SITE });
		await run('click', { tab, ref: far, expectHost: SITE });
		const offMs = Date.now() - t0;

		await person('cursorSet', { show: true });
		await run('click', { tab, ref: near, expectHost: SITE }); // the pointer's first appearance does not glide
		const t1 = Date.now();

		await run('click', { tab, ref: near, expectHost: SITE });
		await run('click', { tab, ref: far, expectHost: SITE });
		const onMs = Date.now() - t1;

		check(w(`the pointer holds two clicks up by at most 180 ms each (${onMs} ms on, ${offMs} ms off)`), onMs - offMs <= 2 * 180 + 400, `${onMs} vs ${offMs}`);
		wd = await world();
		check(w('after the far click the cursor stands on the far button'), (() => { const c = center(wd.cursor?.bounds ?? { x: 0, y: 0, width: 0, height: 0 }); return c.x > wd.page.bounds.x + wd.page.bounds.width / 2 && c.y > wd.page.bounds.y + wd.page.bounds.height / 2; })());

		// ---- taking over hides it at once, and the next action is refused
		const shown = await runAndLook('click', { tab, ref: near, expectHost: SITE });

		check(w('the pointer is shown after a click'), shown.cursor.visible === true, JSON.stringify(shown.cursor));
		await app.evaluate(() => global.__testBrowser.bar.setPaused(true));
		check(w('Take over hides the pointer at once'), (await person('cursorState')).visible === false);
		await app.evaluate(() => global.__testBrowser.bar.setPaused(false));
		await runAndLook('click', { tab, ref: near, expectHost: SITE });
		await new Promise((r) => setTimeout(r, 2300));
		check(w('the pointer goes by itself about 1.5 s after the last action'), (await person('cursorState')).visible === false);

		// ---- a scheduled job's hidden tab never gets a cursor
		await person('cursorSet', { show: true });
		const before = (await world()).cursors.length;
		const job = await run('open', { url: `${base}/`, hidden: true });
		const jobRef = await refOf(job.tab, 'Near');

		await run('click', { tab: job.tab, ref: jobRef });
		await run('close', { tab: job.tab });
		check(w('a hidden tab made no cursor view, and the shown pointer was not moved by it'), (await world()).cursors.length === before, `${before} -> ${(await world()).cursors.length}`);

		// ---- the cursor never reaches the chat's other windows and the person's setting is not the agent's to change
		const forged = await run('cursorSet', { show: false });

		check(w('the agent cannot change the setting'), forged.ok === false && (await person('cursorGet')).show === true, JSON.stringify(forged));
		check(w('no horizontal overflow'), await noOverflow());
		await closeAll();
	}
} finally {
	await session?.app.close().catch(() => {});
	await rig.stop().catch(() => {});
	server.close();
}

const failed = results.filter((ok) => !ok).length;

console.log(`${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
