// C-26: a folder the person opened is deleted (or moved) later. Margin must SAY SO, in one plain message with two ways forward,
// never lose the chat, and never fail a tool call with a raw error. REAL Electron app, THROWAWAY store (:8231), page server
// (:8232), temp profile and data folder; the model and tool server are canned (support/rig.mjs). Folders are throwaway too.
// The UI must be built for this store:  (cd ui/apps/chat && VITE_STORE_URL=http://127.0.0.1:8231 npm run build)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, mockServer, READ_FILE_TOOL, realReadFile, startRig, wait, WIDTHS } from './support/rig.mjs';

const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const shots = process.env.SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'gone-shots-'));
fs.mkdirSync(shots, { recursive: true });
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gone-world-')));
const mk = (n) => { const d = path.join(base, n); fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'README.md'), `# ${n}\n`); return d; };
const [proj1, proj2, proj3] = ['proj-one', 'proj-two', 'proj-three'].map(mk);
const rig = await startRig({ storePort: 8231, uiPort: 8232, name: 'gone' });
const script = [];
const conv = async () => (await rig.get('/api/conversations'))[0];
const messages = async () => (await rig.get('/api/messages')).filter((m) => m.role !== 'system');
const pick = (app, folder) => app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, folder);
let session;
const open = async (args) => {
	session = await launch(rig, args);
	session.server = await mockServer(session.page, {
		tools: [READ_FILE_TOOL],
		toolServer: realReadFile,
		modelReply: (n, body) => (body.messages[body.messages.length - 1]?.role === 'tool' || !script.length ? { text: 'Noted.' } : { call: { name: 'read_file', args: { path: script.shift() } } })
	});
	await session.page.waitForTimeout(6000);
	await session.page.evaluate(() => { location.hash = '#/'; location.reload(); }).catch(() => {});
	await session.page.waitForTimeout(4000);
	return session;
};
const look = (page) => page.evaluate(() => window.dispatchEvent(new Event('focus'))); // the window comes back to the front
const geometry = (page, testids) => page.evaluate((ids) => ({
	vw: window.innerWidth, vh: window.innerHeight,
	boxes: ids.map((id) => { const e = document.querySelector(`[data-testid="${id}"]`); const b = e?.getBoundingClientRect(); return b && { id, left: b.left, right: b.right, top: b.top, bottom: b.bottom, h: b.height, w: b.width, clipped: e.scrollWidth > e.clientWidth + 1 }; })
}), testids);

try {
	await open([proj1]);
	const { page } = session;
	const box = page.getByRole('textbox');
	const send = async (text) => { await box.click(); await box.fill(text); await page.keyboard.press('Enter'); };

	// a chat on the opened folder
	await send('Hello, remember this chat.');
	await wait(async () => (await conv())?.cwd);
	const chat = await conv();
	check('a chat made on the opened folder works in it', chat.cwd === proj1);
	await wait(async () => (await messages()).some((m) => m.role === 'assistant'));
	const kept = (await messages()).length;
	await page.waitForTimeout(1500);

	// the folder is deleted mid-session; the window comes back to the front
	fs.rmSync(proj1, { recursive: true, force: true });
	await look(page);
	const dialog = page.getByTestId('folder-gone-dialog');
	check('the folder is gone: ONE message appears', await dialog.waitFor({ timeout: 15000 }).then(() => true, () => false) && (await dialog.count()) === 1);
	check('it names the folder in plain words', (await page.getByTestId('folder-gone-text').innerText()).includes(proj1) && /cannot find/.test(await page.getByTestId('folder-gone-text').innerText()));
	check('it offers exactly: Open without a folder, Choose another folder', (await dialog.getByRole('button').allInnerTexts()).filter((t) => /folder/.test(t)).sort().join('|') === 'Choose another folder|Open without a folder');
	for (const width of WIDTHS) {
		await session.size(width);
		await page.reload();
		await dialog.waitFor({ timeout: 20000 });
		await page.waitForTimeout(800);
		const g = await geometry(page, ['folder-gone-dialog', 'folder-gone-without', 'folder-gone-choose']);
		await page.screenshot({ path: path.join(shots, `dialog-${width}.png`) });
		check(`${width}: dialog fits the screen, no horizontal overflow`, g.boxes.every((b) => b && b.left >= -1 && b.right <= g.vw + 1) && (await session.noOverflow()));
		if (width < 768) check(`${width}: both buttons are at least 44px tall`, g.boxes.slice(1).every((b) => b.h >= 43.5));
	}
	await session.size(1440);
	// the store remembers it too: nothing was forgotten silently
	const ws = await rig.get('/api/workspace/remembered');
	check('the store still remembers the folder and says it is missing', ws.saved === proj1 && ws.status === 'missing');

	// close the message: the chat's own notice is there, and the chat is untouched
	await page.keyboard.press('Escape');
	await page.waitForTimeout(600);
	await page.evaluate((id) => { location.hash = `#/chat/${id}`; location.reload(); }, chat.id).catch(() => {});
	await page.waitForTimeout(5000);
	const banner = page.getByTestId('folder-gone-banner');
	check('the chat says its folder is gone, at the top', await banner.waitFor({ timeout: 15000 }).then(() => true, () => false));
	check('the chat is still there with all its messages', (await messages()).length >= kept && (await page.getByText('Hello, remember this chat.').count()) > 0);
	check('the notice names the folder and says the chat is safe', /cannot find/.test(await page.getByTestId('folder-gone-banner-text').innerText()) && (await page.getByTestId('folder-gone-banner-text').innerText()).includes('chat is safe'));
	// the dialog is also dismissed for this session (the reload showed it again at "app start": close it)
	if (await dialog.count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(500); }
	for (const width of WIDTHS) {
		await session.size(width);
		await page.reload();
		await page.waitForTimeout(4000);
		if (await dialog.count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(500); }
		await banner.waitFor({ timeout: 15000 });
		const g = await geometry(page, ['folder-gone-banner', 'folder-gone-banner-without', 'folder-gone-banner-choose']);
		await page.screenshot({ path: path.join(shots, `banner-${width}.png`) });
		check(`${width}: banner is ON SCREEN (not scrolled away), fits, its text is not clipped, no horizontal overflow`, g.boxes.every((b) => b && b.left >= -1 && b.right <= g.vw + 1 && !b.clipped) && g.boxes[0].top >= 40 && g.boxes[0].bottom <= g.vh && (await session.noOverflow()));
		if (width < 768) check(`${width}: banner buttons are at least 44px tall`, g.boxes.slice(1).every((b) => b.h >= 43.5));
	}
	await session.size(1440);

	// a tool call in that chat: a plain sentence, no raw error, and the tool is not even started
	script.push('README.md');
	const runsBefore = session.server.runs.length;
	await send('Please read the readme.');
	await wait(async () => (await messages()).some((m) => m.role === 'tool'), 20000);
	const tool = (await messages()).filter((m) => m.role === 'tool').at(-1)?.content ?? '';
	console.log('        the model was told:', tool.slice(0, 140));
	check('the tool call got a plain explanation, not a raw error', /cannot find/.test(tool) && !/ENOENT|no such file|errno/i.test(tool));
	check('the tool was not run in a folder that is not there', session.server.runs.length === runsBefore);

	// choose another folder (the native dialog, scripted to pick proj2)
	await pick(session.app, proj2);
	await page.getByTestId('folder-gone-banner-choose').click();
	await wait(async () => (await conv())?.cwd === proj2);
	check('Choose another folder: the chat now works in the new folder', (await conv()).cwd === proj2);
	check('the notice is gone', await page.getByTestId('folder-gone-banner').waitFor({ state: 'detached', timeout: 10000 }).then(() => true, () => false));
	check('and the chat is still all there', (await messages()).length >= kept);

	// the new folder goes away too: Open without a folder
	fs.rmSync(proj2, { recursive: true, force: true });
	await look(page);
	await page.getByTestId('folder-gone-banner').waitFor({ timeout: 15000 });
	await page.getByTestId('folder-gone-banner-without').click();
	await wait(async () => !(await conv())?.cwd || (await conv()).cwd !== proj2);
	const after = await conv();
	check('Open without a folder: the chat leaves the missing folder', after.cwd !== proj2);
	check('the notice is gone and the chat is kept', await page.getByTestId('folder-gone-banner').waitFor({ state: 'detached', timeout: 10000 }).then(() => true, () => false) && (await messages()).length >= kept);
	// chats live in their workspace's folder (workspaces/<ws>/chats/<chat>, chatdirs.py), or at chats/<chat> until they are moved
	const ownFolder = fs.readdirSync(rig.tmp, { recursive: true }).map(String).find((p) => p.split(path.sep).slice(-3).join('/') === `chats/${chat.id}/work`);
	check('the chat has a folder of its own to work in', Boolean(ownFolder));

	// app start with the opened folder still gone: the dialog comes back by itself; choose another
	await page.evaluate(() => { location.hash = '#/'; location.reload(); }).catch(() => {});
	check('after a reload the app-level message is back (the folder is still missing)', await dialog.waitFor({ timeout: 15000 }).then(() => true, () => false));
	await pick(session.app, proj3);
	await page.getByTestId('folder-gone-choose').click();
	check('Choose another folder (app level): the store now has the new folder, ok', await wait(async () => { const w = await rig.get('/api/workspace/remembered'); return w.path === proj3 && w.status === 'ok'; }));
	await page.waitForTimeout(3000);
	check('and the message is gone', (await page.getByTestId('folder-gone-dialog').count()) === 0);

	// a real app start: close the app, delete the folder, start it again
	await session.app.close();
	fs.rmSync(proj3, { recursive: true, force: true });
	await open([]);
	check('on app start the message appears', await session.page.getByTestId('folder-gone-dialog').waitFor({ timeout: 20000 }).then(() => true, () => false));
	await session.page.screenshot({ path: path.join(shots, 'dialog-start.png') });
	await session.page.getByTestId('folder-gone-without').click();
	await session.page.waitForTimeout(3000);
	console.log('        after: workspace =', JSON.stringify(await rig.get('/api/workspace/remembered')), '| dialogs:', await session.page.getByTestId('folder-gone-dialog').count());
	check('Open without a folder: the store forgets it and the message goes', await wait(async () => { const w = await rig.get('/api/workspace/remembered'); return w.saved === null && w.status === 'none'; }) && (await session.page.getByTestId('folder-gone-dialog').count()) === 0);
	check('no chat was lost along the way', (await rig.get('/api/conversations')).length === 1);
	console.log('        screenshots in', shots);
} finally {
	await session?.app.close().catch(() => {});
	await rig.stop();
	fs.rmSync(base, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length}/${results.length} checks passed`);
process.exit(results.every(Boolean) ? 0 : 1);
