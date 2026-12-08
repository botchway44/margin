// REAL check that a signed-in job can ACT (click, type, select, press, scroll, back, eval) in its hidden tabs, not only
// open and read. The real Electron app (temp profile) runs the real bridge; each request is what the store would hand
// the bridge for a job (`signedInBridge.execute`, the exact code the long-poll calls). The page is https://httpbin.org
// (public: the controller's urlAllowed refuses loopback, and that stays unchanged). Needs the internet.
// A throwaway store on :8131 is started only because the app waits for its store before it is ready; no model is used.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI } from './helpers/stack.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const storeDir = path.resolve(dir, '../store');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'signedin-actions-'));
const STORE = 'http://127.0.0.1:8131';
const t = (n) => path.join(tmp, n);
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8131', '--db', t('chats.db'), '--schedule-dir', t('schedule'), '--prefs-file', t('prefs.json'), '--notebook-dir', t('notebooks'),
	'--chats-dir', t('chats'), '--log-dir', t('logs'), '--notes-dir', t('workspaces'), '--episodes-dir', t('episodes'), '--summarizer-file', t('summarizer.json'), '--workspace-file', t('workspace.json'),
	'--memory-dir', t('memory'), '--traces-url', '', '--no-sandbox'], { cwd: storeDir, stdio: 'ignore' });
const wait = async (fn, ms = 30000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`], env: { ...process.env, LLAMA_STORE_URL: STORE } });
const RUN = 'job-actions';
const act = (action, extra = {}) => app.evaluate((_e, req) => global.__desktop.signedInBridge.execute(req), { action, run: RUN, ...extra });
const ref = (snap, name) => { const line = snap.items.find((i) => new RegExp(`(^|\\s)name=${name}( |$)`).test(i)); const m = line && line.match(/^\[?(\d+)/); return m ? Number(m[1]) : null; };
const refText = (snap, re) => { const line = snap.items.find((i) => re.test(i)); const m = line && line.match(/^\[?(\d+)/); return m ? Number(m[1]) : null; };
const echoed = async (tab) => JSON.parse((await act('eval', { tab, js: 'document.body.innerText' })).result);
try {
	await app.firstWindow();
	await wait(async () => (await app.evaluate(() => global.__desktop?.signedInBridge?.token().length)) || null);
	const windowsBefore = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isVisible()).length);

	const opened = await act('open', { url: 'https://httpbin.org/forms/post' });
	check('1: opened the form page in a hidden tab', opened.ok === true && /forms\/post/.test(opened.url));
	const tab = opened.tab;
	const snap = await act('snapshot', { tab });
	const refs = { name: ref(snap, 'custname'), tel: ref(snap, 'custtel'), comments: ref(snap, 'comments'), submit: refText(snap, /Submit order/) };
	console.log('     refs:', JSON.stringify(refs));
	check('2: snapshot lists the form fields', Object.values(refs).every(Boolean));

	// add a <select> and a long page by eval (the form page has none), then act on them
	const added = await act('eval', { tab, js: `(function(){var s=document.createElement('select');s.name='crust';['thin','thick'].forEach(function(v){var o=document.createElement('option');o.value=v;o.text=v;s.appendChild(o);});document.querySelector('form').appendChild(s);document.body.style.minHeight='4000px';document.title='Order form';return 'ok';})()` });
	check('3a: eval ran in the hidden tab', added.ok === true && added.result === 'ok');
	const title = await act('eval', { tab, js: 'document.title' });
	check('3b: eval reads document.title', title.ok === true && title.result === 'Order form');
	const snap2 = await act('snapshot', { tab });
	const selectRef = ref(snap2, 'crust');
	const submitRef = refText(snap2, /Submit order/);

	const typed = await act('type', { tab, ref: refs.name, text: 'Ama Mensah' });
	check('4a: browser_type fills a text field', typed.ok === true);
	await act('type', { tab, ref: refs.tel, text: '0244000111' });
	const typedValue = await act('eval', { tab, js: `document.querySelector('[name=custname]').value` });
	check('4b: the typed text is really in the field', typedValue.result === 'Ama Mensah');
	const chosen = await act('select', { tab, ref: selectRef, option: 'thick' });
	check('5: browser_select chooses an option', chosen.ok === true && (await act('eval', { tab, js: `document.querySelector('[name=crust]').value` })).result === 'thick');

	const scrolled = await act('scroll', { tab, direction: 'down' });
	const y = await act('eval', { tab, js: 'window.scrollY' });
	check('6: browser_scroll moves the page', scrolled.ok === true && Number(y.result) > 100);

	const clicked = await act('click', { tab, ref: submitRef });
	const form = (await echoed(tab)).form;
	check('7: browser_click on submit sent the form and the page echoes our values', clicked.ok === true && /post/.test(clicked.url) && form.custname === 'Ama Mensah' && form.custtel === '0244000111' && form.crust === 'thick');

	const back = await act('back', { tab });
	check('8: browser_back returns to the form', back.ok === true && /forms\/post/.test(back.url));

	// press Enter in a field submits the form
	const snap3 = await act('snapshot', { tab });
	await act('type', { tab, ref: ref(snap3, 'custname'), text: 'Kofi Enter' });
	const pressed = await act('press', { tab, key: 'Enter' });
	const form2 = (await echoed(tab)).form;
	check('9: browser_press Enter submits the form', pressed.ok === true && form2.custname === 'Kofi Enter');

	// password refusal: add a password input and try to type in it
	await act('back', { tab });
	await act('eval', { tab, js: `(function(){var p=document.createElement('input');p.type='password';p.name='pw';document.querySelector('form').appendChild(p);return 1;})()` });
	const snap4 = await act('snapshot', { tab });
	const pw = await act('type', { tab, ref: ref(snap4, 'pw'), text: 'hunter2' });
	const pwValue = await act('eval', { tab, js: `document.querySelector('[name=pw]').value` });
	check('10: a password field is refused and stays empty', pw.ok === false && /password/.test(pw.error) && pwValue.result === '');

	const windowsAfter = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isVisible()).length);
	check('11: no window became visible while the job acted', windowsAfter === windowsBefore);
	await act('end');
	check('12: ending the run closes its tab', (await app.evaluate(() => global.__desktop.agentBrowser.state().tabs.length)) === 0);
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close();
	store.kill();
}
const passed = results.filter(Boolean).length;
console.log(`${passed}/${results.length}`);
process.exit(passed === results.length ? 0 : 1);
