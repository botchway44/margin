// The Files tab rows of downloaded files (C-359) in the real Electron app at 1440, 1024, 768 and 390: "from <site>", the chip Downloaded or Not opened, no horizontal overflow, 44px rows on touch widths.
// The downloads are made through the store's own route (the way the desktop app hands one over) into a throwaway store; no real site.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import { setViewport } from './helpers/window.mjs';
import { navKind, navOk } from './helpers/nav.mjs';
import { fetchPageToken } from './helpers/page-token.mjs';
import fs from 'node:fs';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const results = [];
const check = (n, ok, extra = '') => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n, ok ? '' : extra));
const token = await fetchPageToken(STORE, UI);
const post = async (p, body, tok = false) => (await fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json', ...(tok ? { 'x-margin-ui': token } : {}) }, body: JSON.stringify(body) })).json();
const CHAT = 'cccccccc-1111-4111-8111-111111111111';
await post('/api/conversations/put', { docs: [{ id: CHAT, name: 'Budget chat', lastModified: Date.now(), currNode: 'm-1' }] });
const ws = (await post('/api/conversations/get', { ids: [CHAT] }))[0].workspaceId;
fs.mkdirSync(path.join(DATA, 'cache', 'downloads-in'), { recursive: true });
const give = async (name, bytes, host) => {
	const staged = `${Math.random().toString(16).slice(2)}.part`;

	fs.writeFileSync(path.join(DATA, 'cache', 'downloads-in', staged), bytes);

	return post(`/api/chats/${CHAT}/browser-downloads`, { staged, name, host }, true);
};
const csv = await give('report.csv', 'a,b\n1,2\n', 'docs.example.com');
const exe = await give('setup', Buffer.concat([Buffer.from('MZ'), Buffer.alloc(40)]), 'files.example.com');
check('the store kept both and says where each is', csv.ok && exe.ok && exe.notOpened === true);

const app = await electron.launch({ args: [dir] });
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 90000 });
	for (const width of [1440, 1024, 768, 390]) {
		await setViewport(app, page, width, 900, 500);
		const at = `@${width}`;
		await page.evaluate((h) => { location.hash = h; location.reload(); }, `#/projects/${ws}`);
		await page.getByTestId('project-tab-files').click({ timeout: 30000 });
		await page.getByTestId('project-files').waitFor({ timeout: 15000 });
		const row = (name) => page.locator(`[data-testid=project-file-row][data-file$="${name}"]`);
		check(`1${at}: STATE: the csv row knows its site and is not marked unopened`, (await row('report.csv').getAttribute('data-from')) === 'docs.example.com' && (await row('report.csv').getAttribute('data-not-opened')) === 'no');
		check(`2${at}: STATE: the program row knows its site and is marked not opened`, (await row('setup').getAttribute('data-from')) === 'files.example.com' && (await row('setup').getAttribute('data-not-opened')) === 'yes');
		check(`3${at}: the rows say Downloaded and Not opened, with the site in the line`, (await row('report.csv').getByTestId('row-status').innerText()).includes('Downloaded') && (await row('setup').getByTestId('row-status').innerText()).includes('Not opened') && (await row('report.csv').getByTestId('project-file-line').innerText()).includes('from docs.example.com'));
		check(`4${at}: no horizontal overflow, and the right nav is there`, (await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)) && navOk(await navKind(page), width));
		if (width <= 768) check(`5${at}: rows are at least 44px tall`, (await row('report.csv').evaluate((e) => e.getBoundingClientRect().height)) >= 43.5);
		if (width === 1440 || width === 390) { await page.screenshot({ path: `/tmp/downloads-files-${width}.png` }); }
	}
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close();
}
const passed = results.filter(Boolean).length;
console.log(`${passed}/${results.length}`);
process.exit(passed === results.length ? 0 : 1);
