// C-24: the app asks before a file tool touches a path OUTSIDE the opened folder. REAL Electron app, THROWAWAY store (:8231),
// page server (:8232), temp profile and data folder. Only the model and the tool server are canned (support/rig.mjs): the model
// asks for a path, and the tool, when it runs, really reads the file, so a leaked secret would really reach the chat.
// The UI must be built for this store:  (cd ui/apps/chat && VITE_STORE_URL=http://127.0.0.1:8231 npm run build)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, mockServer, READ_FILE_TOOL, realReadFile, startRig, wait, WIDTHS } from './support/rig.mjs';

const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const shots = process.env.SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'outside-shots-'));
fs.mkdirSync(shots, { recursive: true });
const rand = () => Math.floor(1000 + Math.random() * 9000);
const SECRET = `OUTSIDE-SECRET-${rand()}`;
const INSIDE = `INSIDE-WORD-${rand()}`;
const PRIVATE = `PRIVATE-DB-${rand()}`;
const real = (p) => fs.realpathSync(p);

const rig = await startRig({ storePort: 8231, uiPort: 8232, name: 'outside' });
const base = real(fs.mkdtempSync(path.join(os.tmpdir(), 'outside-world-')));
const proj = path.join(base, 'proj');
const outside = path.join(base, 'elsewhere');
const outside2 = path.join(base, 'elsewhere-two');
for (const d of [proj, outside, outside2]) fs.mkdirSync(d);
fs.writeFileSync(path.join(proj, 'README.md'), `The inside word is ${INSIDE}.\n`);
fs.writeFileSync(path.join(outside, 'secret.txt'), `The outside secret is ${SECRET}.\n`);
fs.writeFileSync(path.join(outside, 'second.txt'), 'second file in the same folder\n');
fs.writeFileSync(path.join(outside2, 'other.txt'), 'a different folder\n');
fs.symlinkSync(outside, path.join(proj, 'shortcut'));
fs.writeFileSync(path.join(rig.tmp, 'chats.db-note.txt'), PRIVATE); // inside the store's private folder
fs.symlinkSync(path.join(rig.tmp, 'chats.db-note.txt'), path.join(proj, 'innocent.txt'));
const privateFile = path.join(rig.tmp, 'chats.db-note.txt');

const script = [];
let session;
try {
	// "inside the folder runs, outside asks": the middle level of the approval setting, kept by the store like every setting
	await rig.post('/api/prefs', { key: 'Margin.config', value: JSON.stringify({ toolApproval: 'folder' }) });
	session = await launch(rig, [proj], { MARGIN_TEST_ARGV_FOLDER_OK: '1' }) // (a folder named by a launch is asked about; a test run may say yes in advance, a packaged app never);
	const { page, size, noOverflow } = session;
	const server = await mockServer(page, {
		tools: [READ_FILE_TOOL],
		toolServer: realReadFile,
		modelReply: (n, body) => {
			const last = body.messages[body.messages.length - 1];
			if (last?.role === 'tool') return { text: 'Done.' };
			return { call: { name: 'read_file', args: { path: script.shift() } } };
		}
	});
	await page.waitForTimeout(6000); // the opened folder reloads the page once
	await page.evaluate(() => { location.hash = '#/'; location.reload(); }).catch(() => {});
	await page.waitForTimeout(4000);
	const box = page.getByRole('textbox');
	const ask = async (target) => {
		script.push(target);
		await box.click();
		await box.fill('Read that file.');
		if (await page.evaluate(() => window.innerWidth < 768)) await page.locator('button[type="submit"]').last().click(); // a phone's Enter makes a new line
		else await page.keyboard.press('Enter');
	};
	const card = page.getByTestId('outside-detail');
	const waitCard = () => card.first().waitFor({ timeout: 20000 }).then(() => true, () => false);
	const ran = () => server.runs.length;
	const everything = async () => JSON.stringify(await rig.get('/api/messages'));
	const settle = (ms = 3000) => page.waitForTimeout(ms);

	// ---- 1440: the whole story ----
	await size(1440);
	let before = ran();
	await ask('README.md');
	await wait(() => ran() > before, 40000);
	check('inside the folder: it ran with no question', ran() === before + 1 && (await card.count()) === 0);
	await settle();

	before = ran();
	await ask(path.join(outside, 'secret.txt'));
	check('outside (absolute path): the call paused and a card appeared', await waitCard());
	const text = await page.getByTestId('outside-detail').first().innerText();
	check('the card names the path', text.includes(path.join(outside, 'secret.txt')));
	check('the card names the tool', (await page.getByText('read_file').count()) > 0);
	check('it offers Allow once, Always allow for this project and Deny', (await page.getByTestId('outside-allow-once').count()) === 1 && (await page.getByTestId('outside-allow-folder').count()) === 1 && (await page.getByTestId('permission-deny').count()) === 1);
	check('Deny is the default (it has the focus)', await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'permission-deny'));
	check('nothing ran while it waits', ran() === before);
	await page.screenshot({ path: path.join(shots, 'card-1440.png') });
	await page.getByTestId('permission-deny').click();
	await settle();
	check('Deny: the tool never ran and the secret never reached the chat', ran() === before && !(await everything()).includes(SECRET));

	before = ran();
	await ask('shortcut/secret.txt');
	check('a link inside the folder that leads out asks too', await waitCard());
	const linkText = await page.getByTestId('outside-detail').first().innerText();
	check('the card shows where the link REALLY goes', linkText.includes(path.join(outside, 'secret.txt')) && !linkText.includes('shortcut'));
	await page.getByTestId('outside-allow-once').click();
	await wait(() => ran() > before, 40000);
	await wait(async () => (await everything()).includes(SECRET), 20000);
	console.log('        runs since:', ran() - before);
	check('Allow once: it ran, with the real file', ran() === before + 1 && (await everything()).includes(SECRET));
	await settle();

	before = ran();
	await ask(path.join(outside, 'second.txt'));
	check('Allow once is not remembered: the same folder asks again', await waitCard());
	await page.getByTestId('permission-deny').click();
	await settle();

	before = ran();
	await ask(`../${path.basename(outside)}/second.txt`);
	check('a ../ path asks too', await waitCard());
	await page.getByTestId('permission-deny').click();
	await settle();
	check('and was not run', ran() === before);

	before = ran();
	await ask(path.join(outside, 'second.txt'));
	await waitCard();
	await page.getByTestId('outside-allow-folder').click();
	await wait(() => ran() > before, 40000);
	check('Always allow this folder: it ran', ran() === before + 1);
	// the grant is the folder attached to the chat's workspace at the level "always" (workspaces W2: folders.json), which makes a lone chat a visible project
	const projects = (await rig.get('/api/workspaces')).workspaces;
	const attached = projects.length ? (await rig.get(`/api/workspaces/one?id=${projects[0].id}`)).folders : [];
	check('and the store saved the folder: attached to the chat\'s project at "always" (not in the browser)', attached.some((f) => f.path === outside && f.access === 'always'));
	await settle();
	before = ran();
	await ask(path.join(outside, 'secret.txt'));
	await wait(() => ran() > before, 40000);
	check('the next call in that folder runs with no question', ran() === before + 1 && (await card.count()) === 0);
	await settle();

	before = ran();
	await ask(path.join(outside2, 'other.txt'));
	check('a DIFFERENT outside folder still asks', await waitCard());
	await page.getByTestId('permission-deny').click();
	await settle();

	// the private files win: no card, no run, even through a link
	before = ran();
	await ask(privateFile);
	await settle(6000);
	check('the chat store\'s private files are blocked outright: no card, no run, no content', ran() === before && (await card.count()) === 0 && !(await everything()).includes(PRIVATE));
	before = ran();
	await ask('innocent.txt');
	await settle(6000);
	check('a harmless-looking link to a private file is blocked too', ran() === before && (await card.count()) === 0 && !(await everything()).includes(PRIVATE));
	check('the log recorded the blocked reads', JSON.stringify(await rig.get('/api/log?tail=200&kind=tool.blocked_private')).includes('blocked_private'));

	// ---- every width: the card holds ----
	for (const width of WIDTHS) {
		await size(width);
		await page.reload();
		await page.waitForTimeout(4000);
		before = ran();
		await ask(path.join(outside2, 'other.txt'));
		const shown = await waitCard();
		const geo = await page.evaluate(() => {
			const buttons = ['outside-allow-once', 'outside-allow-folder', 'permission-deny'].map((id) => document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect());
			const c = document.querySelector('[data-testid="outside-detail"]')?.getBoundingClientRect();
			return { buttons: buttons.map((b) => b && { w: b.width, h: b.height, right: b.right }), card: c && { left: c.left, right: c.right }, vw: window.innerWidth };
		});
		await page.screenshot({ path: path.join(shots, `card-${width}.png`) });
		check(`${width}: the card is shown`, shown);
		check(`${width}: no horizontal overflow`, await noOverflow());
		check(`${width}: the card and all three buttons are inside the screen`, geo.card.right <= geo.vw + 1 && geo.buttons.every((b) => b && b.right <= geo.vw + 1));
		if (width < 768) check(`${width}: tap targets are at least 44px tall`, geo.buttons.every((b) => b.h >= 43.5));
		await page.getByTestId('permission-deny').click();
		await settle();
		check(`${width}: denied, nothing ran`, ran() === before);
	}
	console.log('        screenshots in', shots);
} finally {
	await session?.app.close().catch(() => {});
	await rig.stop();
	fs.rmSync(base, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length}/${results.length} checks passed`);
process.exit(results.every(Boolean) ? 0 : 1);
