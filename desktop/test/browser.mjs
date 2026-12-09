// The in-app browser, in the real desktop app: opens a real public form, fills it with real clicks and typing,
// submits it, reads the answer; refuses localhost (a local server counts the hits); the person can take over.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const results = [];
const check = (n, ok, extra = '') => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n, ok ? '' : extra));

let hits = 0;
let tab2 = null;
const local = http.createServer((_q, r) => { hits++; r.end('secret'); }).listen(0, '127.0.0.1');
await new Promise((r) => local.once('listening', r));
const port = local.address().port;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`], env: { ...process.env, LLAMA_BROWSER_ACTION_TIMEOUT_MS: '5000' } });
const run = (action, args = {}) => app.evaluate((_e, [a, g]) => global.__desktop.agentBrowser.run(a, g), [action, args]);
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.waitForTimeout(3000);

	const labels = await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.map((i) => i.label));
	check('the app menu has a Browser menu', labels.includes('Browser'), labels.join(','));

	const opened = await run('open', { url: 'https://httpbin.org/forms/post' });
	check('opens a public page', opened.ok && opened.status === 200, JSON.stringify(opened));
	let tab = opened.tab;
	const snap = await run('snapshot', { tab });
	check('snapshot lists the form fields with their labels', snap.ok && snap.items.some((i) => i.includes('Customer name')) && snap.items.some((i) => i.includes('Medium')), JSON.stringify(snap).slice(0, 300));
	const ref = (word) => Number(snap.items.find((i) => i.includes(word)).match(/^\[(\d+)\]/)[1]);

	await run('type', { tab, ref: ref('Customer name'), text: 'Ada Lovelace' });
	await run('type', { tab, ref: ref('Telephone'), text: '555-0100' });
	await run('type', { tab, ref: ref('E-mail'), text: 'ada@example.com' });
	await run('click', { tab, ref: ref('Medium') });
	await run('click', { tab, ref: ref('Extra Cheese') });
	await run('type', { tab, ref: ref('Delivery instructions'), text: 'ring the bell' });
	const filled = await run('snapshot', { tab });
	check('typed text, a radio button and a checkbox took effect', filled.items.some((i) => i.includes('value="Ada Lovelace"')) && filled.items.some((i) => i.includes('Medium') && i.includes('(checked)')) && filled.items.some((i) => i.includes('Extra Cheese') && i.includes('(checked)')), filled.items.join('\n'));

	const submit = filled.items.find((i) => i.includes('Submit order'));
	const sent = await run('click', { tab, ref: Number(submit.match(/^\[(\d+)\]/)[1]) });
	check('clicking submit goes to the answer page', sent.ok && sent.url === 'https://httpbin.org/post', JSON.stringify(sent));
	const answer = await run('snapshot', { tab });
	const flat = answer.text.replace(/\s+/g, '');
	check('the server received exactly what was typed and chosen', ['"custname":"AdaLovelace"', '"custemail":"ada@example.com"', '"custtel":"555-0100"', '"comments":"ringthebell"', '"size":"medium"', '"topping":"cheese"'].every((f) => flat.includes(f)), answer.text.slice(0, 500));

	const shot = await run('screenshot', { tab });
	check('screenshot returns a PNG', shot.ok && Buffer.from(shot.png, 'base64').subarray(1, 4).toString() === 'PNG', JSON.stringify(shot).slice(0, 100));
	const ev = await run('eval', { tab, js: 'document.location.pathname' });
	check('eval reads the page', ev.ok && ev.result === '/post', JSON.stringify(ev));

	for (const url of [`http://127.0.0.1:${port}/`, `http://localhost:${port}/`, 'file:///etc/hosts']) {
		const r = await run('open', { url });
		check(`refuses ${url.split(':')[0]}:// ${url.includes('localhost') ? 'localhost' : url.includes('127') ? '127.0.0.1' : 'file'}`, r.ok === false, JSON.stringify(r));
	}
	// the same address written the sneaky ways: IPv6 with the IPv4 hidden inside, a bare integer, an IPv6 loopback
	for (const url of [`http://[::ffff:7f00:1]:${port}/`, `http://[::ffff:127.0.0.1]:${port}/`, `http://[::7f00:1]:${port}/`, `http://[::1]:${port}/`, `http://2130706433:${port}/`, `http://[64:ff9b::7f00:1]:${port}/`, `http://0x7f.1:${port}/`]) {
		const r = await run('open', { url });
		check(`refuses ${url}`, r.ok === false, JSON.stringify(r));
	}
	check('the local server never saw a request', hits === 0, String(hits));

	// typing into a contenteditable replaces what is there; pressing a key types it
	await run('eval', { tab, js: "document.body.innerHTML = '<div contenteditable=true id=ce>old text</div><input id=in>'; 1" });
	const forms = await run('snapshot', { tab });
	const ceRef = Number(forms.items.find((i) => i.includes('old text') || i.includes('textbox') || i.startsWith('[1]')).match(/^\[(\d+)\]/)[1]);
	await run('type', { tab, ref: ceRef, text: 'new text' });
	const ce = await run('eval', { tab, js: "document.getElementById('ce').innerText" });
	check('typing into a contenteditable replaces its text', ce.ok && ce.result === 'new text', JSON.stringify(ce));
	const inputLine = forms.items.find((i) => i.includes('input:text'));
	await run('click', { tab, ref: Number(inputLine.match(/^\[(\d+)\]/)[1]) });
	await run('press', { tab, key: 'h' });
	await run('press', { tab, key: 'i' });
	const typed = await run('eval', { tab, js: "document.getElementById('in').value" });
	check('pressing keys types them', typed.ok && typed.result === 'hi', JSON.stringify(typed));

	// a page stuck in an endless loop is closed and the browser keeps working
	const hung = await run('eval', { tab, js: 'while (true) {}' });
	check('a hung page is cut off with a clear message', hung.ok === false && /took more than/.test(hung.error), JSON.stringify(hung));
	const after = await run('open', { url: 'https://example.com' });
	check('and the browser still works afterwards', after.ok === true, JSON.stringify(after));
	await run('close', { tab: after.tab });

	// no more than 12 tabs
	const opened12 = [];
	for (let i = 0; i < 13; i++) opened12.push(await run('open', { url: 'https://example.com' }));
	check('the 13th tab is refused', opened12.slice(0, 12).every((r) => r.ok) && opened12[12].ok === false && /tabs are open/.test(opened12[12].error), JSON.stringify(opened12[12]));
	for (const r of opened12) if (r.ok) await run('close', { tab: r.tab });
	await run('open', { url: 'https://httpbin.org/forms/post' }).then((r) => (tab2 = r.tab));

	tab = tab2;
	await app.evaluate(() => global.__desktop.agentBrowser.bar.setPaused(true));
	const refused = await run('snapshot', { tab });
	check('while the person has taken over, the agent is refused', refused.ok === false && /taken over/.test(refused.error), JSON.stringify(refused));
	await app.evaluate(() => global.__desktop.agentBrowser.bar.setPaused(false));
	check('after handing back, it works again', (await run('snapshot', { tab })).ok === true);

	const viaBridge = await page.evaluate(() => window.desktop.browser.run('tabs', {}));
	check('the chat page reaches the browser through the preload bridge', viaBridge.ok && viaBridge.tabs.length === 1, JSON.stringify(viaBridge));
	const closed = await run('close', { tab });
	check('closing a tab removes it', closed.ok && (await run('tabs')).tabs.length === 0);
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close();
	local.close();
}
const passed = results.filter(Boolean).length;
console.log(`${passed}/${results.length}`);
process.exit(passed === results.length ? 0 : 1);
