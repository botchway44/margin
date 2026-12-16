// The whiteboard in a chat, slice 2 (docs/plans/chat-whiteboard.md, C-399): the MODEL uses the board. The model is a FAKE (page.route on /v1/chat/completions answers a fixed script of tool calls);
// the app, the chat page, the Board tab, the permission flow and the chat store are real: the REAL Electron app on a THROWAWAY stack (helpers/stack-scripted.mjs: its own store, data folder and
// ports; never :8123 / :8124 / ~/.margin). Build the chat page first (cd ui/apps/chat && npm run build).
// Asserts STATE (the board's `data-shapes`, the files in the chat's folder, the messages in the store, the tool lists the page sent), never page text.
//   - /board flowchart opens the Board tab, draws the template's starter layout and adds the template's instructions to the chat;
//   - Get feedback adds a card ("Board: ...") to the message box; it is sent with the message;
//   - the fake model reads the board (board_read: fenced text of what is drawn), edits it (board_edit: a box and a note, drawn at once on the open board, no card: Always allow),
//     tries to clear it (board_remove: the approval card says what would go; Deny leaves the board as it was), then removes the box it added (Allow once: it is gone);
//   - the saved file holds the box (marked as the model's) and then has it deleted; a chat with no board is not offered the board's tools, only board_show, which opens one (the page's own tool list), a chat with one is;
//   - board_show opens the Board tab, board_edit lands, board_hide closes it (the tab is gone, the saved file keeps the edit, board_read still reads it); on a phone board_hide says there is no side panel;
//   - at 390 px (a phone has no side panel, so no Board tab and no Get feedback) the same script runs through the SAVED file: the store is read and written, the card still asks;
//   - "Allow removals in this chat" (C-420): the card's third button; after it the rest of that chat removes with no card; a Blocked board_remove is still refused; another chat, and this one after a switch, ask again;
//   - no horizontal overflow at 1440, 1024, 768 and 390.
// Run: node desktop/test/whiteboard-model.mjs   (WHITEBOARD_MODEL_ONLY=1440 limits the widths; WHITEBOARD_MODEL_SHOTS=dir keeps screenshots)
import { electron } from './helpers/launch.mjs';
import { activeTab, openTabs } from './helpers/panel.mjs';
import { fetchPageToken } from './helpers/page-token.mjs';
import { STORE, UI, UI_RE } from './helpers/stack-scripted.mjs';
import { setViewport } from './helpers/window.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const post = (p, body) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const results = [];
const check = (name, ok, extra = '') => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : extra));
const id = () => crypto.randomUUID();
const SHOTS = process.env.WHITEBOARD_MODEL_SHOTS || os.tmpdir();
const ONLY = process.env.WHITEBOARD_MODEL_ONLY?.split(',');
const made = [];
/** chat id -> the label of its seeded first message ('hello <label>'): how a request of the fake model is told to belong to the chat under test */
const labelOf = new Map();
/** the first message of the chat the test is working in (set by go); a request of any OTHER chat (a late one of the chat before) is answered plainly, never scripted, probed or recorded */
let focus = null;

/** a level of the board's tools in the store (Connectors, Whiteboard): 'blocked' | 'ask' | 'allow' for each tool named */
const setLevels = async (token, tools) => (await fetch(`${STORE}/api/connectors/board/permissions`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-margin-ui': token }, body: JSON.stringify({ tools }) })).status;

async function seed(label) {
	const conv = id();
	const root = { id: id(), convId: conv, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 6000 };
	const user = { id: id(), convId: conv, role: 'user', type: 'text', content: `hello ${label}`, extra: [], parent: root.id, children: [], timestamp: Date.now() - 5000 };

	root.children.push(user.id);
	await post('/api/conversations/put', { docs: [{ id: conv, name: `zz-whiteboard-model-${label}`, lastModified: Date.now(), currNode: user.id }] });
	await post('/api/messages/put', { docs: [root, user] });
	made.push(conv);
	labelOf.set(conv, label);

	return conv;
}

const until = async (fn, ms = 10000) => {
	const end = Date.now() + ms;

	while (Date.now() < end) {
		if (await fn()) return true;

		await new Promise((r) => setTimeout(r, 150));
	}

	return false;
};

/** the saved board of a chat, as the store reads it back: every element (deleted ones too), or null when there is no file */
async function saved(conv) {
	const body = await (await fetch(`${STORE}/api/chats/${conv}/board`)).json();

	return body.exists ? JSON.parse(body.text).elements.filter((e) => e !== null) : null;
}

const chunk = (obj) => `data: ${JSON.stringify({ id: 'chatcmpl-scripted', object: 'chat.completion.chunk', model: 'scripted', ...obj })}\n\n`;
const usage = { usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }, timings: { prompt_n: 100, predicted_n: 20, prompt_ms: 10, predicted_ms: 10 } };
const callOf = (n, name, args) => ({ index: 0, id: `call_${n}`, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const toolReply = (call) => chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: '', tool_calls: [call] }, finish_reason: null }] }) + chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], ...usage }) + 'data: [DONE]\n\n';
const textReply = (text) => chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: text }, finish_reason: null }] }) + chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], ...usage }) + 'data: [DONE]\n\n';

/** what the fake model was asked: the tool names the page offered, and the tool results it was shown, per request that carried tools */
const asked = [];
/** the script: by how many tool results the conversation holds so far (0 = just the person's message) */
let SCRIPT = [
	() => ['board_read', {}],
	() => ['board_edit', { operations: [{ id: 'cache', kind: 'box', label: 'Cache', op: 'add', x: 420, y: 320 }, { op: 'note', target: 's2', text: 'Add an error path here' }] }],
	() => ['board_remove', { clear: true }],
	() => ['board_remove', { ids: ['cache'] }]
];

const MAIN_SCRIPT = SCRIPT;
/** a script for ONE chat (by its first message), used in place of SCRIPT: lets two chats run different calls at once */
const PER_CHAT = new Map();
/** a chat whose first model turn is HELD until released (by its first message): { hit, release } */
const HOLD = new Map();

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'] });

try {
	const page = await app.firstWindow();

	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.waitForTimeout(3000);



	let probe = async () => ({});

	await page.route('**/v1/chat/completions', async (route) => {
		try {
			await answer(route);
		} catch (error) {
			console.log('route error:', String(error).slice(0, 200));
			await route.abort().catch(() => undefined);
		}
	});

	async function answer(route) {
		const req = route.request();

		if (req.method() !== 'POST') return route.continue();

		let body = {};

		try { body = JSON.parse(req.postData() || '{}'); } catch { /* not json */ }

		if (body.n_predict === 0) return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });

		const names = (body.tools ?? []).map((t) => t.function?.name);

		const headers = { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' };

		const who = (body.messages ?? []).find((m) => m.role === 'user');
		const first = typeof who?.content === 'string' ? who.content : JSON.stringify(who?.content ?? '');

		const held = HOLD.get(first);

		if (held && (body.messages ?? []).every((m) => m.role !== 'tool')) {
			held.hit = true;
			await held.promise;
		}

		if (focus !== null && first !== focus && !PER_CHAT.has(first)) return route.fulfill({ status: 200, headers, body: textReply('Nothing to read here.') });

		if (!names.some((n) => n.startsWith('board_'))) {
			if (names.length > 0) asked.push({ names, results: [] });

			return route.fulfill({ status: 200, headers, body: textReply('Nothing to read here.') });
		}

		const results = (body.messages ?? []).filter((m) => m.role === 'tool').map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)));
		const step = results.length;
		// (a request of another chat never gets here: see `focus`)
		const state = await probe(step).catch((error) => ({ card: -1, error: String(error).slice(0, 120), step }));

		asked.push({ names, results, state, step });

		const lines = PER_CHAT.get(first) ?? SCRIPT;

		if (step >= lines.length) return route.fulfill({ status: 200, headers, body: textReply('That is my feedback on the board.') });

		const [name, args] = lines[step]();

		return route.fulfill({ status: 200, headers, body: toolReply(callOf(step + 1, name, args)) });
	}

	const panel = () => page.getByTestId('side-panel');
	const board = () => page.getByTestId('board');
	const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	const go = async (hash, reload = false) => {
		const conv = hash.split('/').pop();

		if (labelOf.has(conv)) focus = `hello ${labelOf.get(conv)}`;

		await page.evaluate(([h, r]) => { location.hash = h; if (r) location.reload(); }, [hash, reload]);
		await page.waitForTimeout(reload ? 3500 : 1000);
	};
	/** switches chat the way a click on a chat link does (the router, no page load: `location.hash =` reloads the whole page, which would end any in-memory grant by itself) */
	const inApp = async (hash) => {
		focus = `hello ${labelOf.get(hash.split('/').pop())}`;
		await page.evaluate((h) => { const a = document.createElement('a'); a.href = h; document.body.append(a); a.click(); a.remove(); }, hash);
		await page.waitForTimeout(1500);
	};
	const shapes = async () => Number((await board().getAttribute('data-shapes')) ?? -1);
	/** closes the board tab with its x: in the row of tabs from 1024 px, in the tab list below it */
	async function closeTab() {
		if (await page.getByTestId('side-tabs').count()) return page.getByTestId('side-tab-close').click();

		await page.getByTestId('side-tabs-button').click();
		await page.getByTestId('side-tabs-menu').waitFor({ timeout: 5000 });
		await page.getByTestId('side-tabs-menu').getByRole('button', { name: /^Close / }).first().click();
		if (await page.getByTestId('side-tabs-menu').count()) await page.getByTestId('side-tabs-button').click();
	}
	const ready = () => board().waitFor({ timeout: 20000 }).then(() => page.waitForSelector('[data-testid=board][data-phase=ready] .excalidraw', { timeout: 30000 }));
	const composer = () => page.locator('textarea, [contenteditable="true"]').first();
	const messages = async (conv) => (await (await fetch(`${STORE}/api/messages`)).json()).filter((m) => m.convId === conv);
	const send = async (text) => {
		await composer().click();
		await page.keyboard.type(text);
		await page.keyboard.press('Enter');
	};

	for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [390, 844]].filter(([w]) => !ONLY || ONLY.includes(String(w)))) {
		const label = String(width);
		const phone = width <= 430;
		const a = await seed(`a${label}`);
		const b = await seed(`b${label}`);
		const token = await fetchPageToken(STORE, UI);

		asked.length = 0;
		await setViewport(app, page, width, height, 600);

		if (phone) {
			// a phone has no side panel: the board is a file the model reaches through the store, so the starter layout is put there
			const template = await (await fetch(`${STORE}/api/board/templates/flowchart`)).json();
			const put = await fetch(`${STORE}/api/chats/${a}/board`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-margin-ui': token }, body: JSON.stringify(template.layout) });

			check(`${label}: the starter layout is saved as the chat's board (${put.status})`, put.status === 200);
			await go(`#/chat/${a}`, true);
			check(`${label}: a phone offers no side panel, so no Board tab and no Get feedback`, (await panel().count()) === 0 && (await page.getByTestId('board-feedback').count()) === 0);
		} else {
			await go(`#/chat/${a}`, true);
			await page.getByTestId('side-panel-toggle').click();
			await panel().waitFor({ timeout: 10000 });

			// ---- /board <template>: the tab, the starter layout, the template's instructions
			await composer().click();
			await page.keyboard.type('/board flowchart');
			await page.keyboard.press('Enter');
			await ready();
			check(`${label}: /board flowchart opens the board as the one tab on show (${(await openTabs(page)).join(',')})`, (await openTabs(page)).join() === 'board' && (await activeTab(page)) === 'board');

			const drawn = await until(async () => (await shapes()) >= 5, 15000);

			check(`${label}: the template's starter layout is drawn on the empty board (${await shapes()} things)`, drawn);

			const noted = await until(async () => (await messages(a)).some((m) => m.role === 'system' && m.type !== 'root' && m.content.includes('Whiteboard template:')), 8000);

			check(`${label}: the template's instructions joined this chat's system message`, noted, JSON.stringify((await messages(a)).filter((m) => m.role === 'system').map((m) => [m.type, m.content.slice(0, 50)])));
			check(`${label}: the starter layout is saved in the chat's own file`, await until(async () => ((await saved(a)) ?? []).some((e) => e.id === 's2'), 8000));

			// ---- Get feedback: a card in the message box, sent with the message
			const feedback = page.getByTestId('board-feedback');

			check(`${label}: Get feedback is on for a board with a drawing`, await feedback.isEnabled());
			await feedback.click();
		}

		const before = phone ? ((await saved(a)) ?? []).length : await shapes();

		// what the page shows as the model asks: the permission card, the board's own count
		probe = async (step) => ({
			card: await page.getByTestId('permission-deny').count(),
			question: (await page.getByTestId('permission-question').count()) ? await page.getByTestId('permission-question').first().textContent() : '',
			shapes: phone ? null : await shapes(),
			step
		});

		await send(phone ? 'What do you think of my board?' : 'Give me feedback on my board.');

		// ---- the script runs: board_read, board_edit (no card), board_remove clear (card: Deny), board_remove cache (card: Allow once)
		const card = page.getByTestId('permission-deny');

		check(`${label}: the approval card appears for the clear`, await card.waitFor({ timeout: 60000 }).then(() => true, () => false));

		const question = (await page.getByTestId('permission-question').count()) ? await page.getByTestId('permission-question').first().textContent() : '';

		check(`${label}: the card asks in the person's words what would go (${question})`, /^Clear the whole board \(\d+ shapes\)\?$/.test(question ?? ''), question ?? '');
		check(`${label}: reading and editing ran without asking (no card when the model came back after each)`, asked.filter((r) => r.step === 1 || r.step === 2).length === 2 && asked.filter((r) => r.step === 1 || r.step === 2).every((r) => r.state.card === 0));

		if (!phone) await page.screenshot({ path: path.join(SHOTS, `whiteboard-model-${width}-card.png`) });

		check(`${label}: no horizontal overflow with the approval card up (${await overflow()}px)`, (await overflow()) <= 0);
		await page.getByTestId('permission-deny').click();

		const second = page.getByTestId('permission-allow-once');

		check(`${label}: after Deny the model is asked again and removes the box it added: a second card`, await second.waitFor({ timeout: 60000 }).then(() => true, () => false));

		const question2 = (await page.getByTestId('permission-question').count()) ? await page.getByTestId('permission-question').first().textContent() : '';

		check(`${label}: the second card names the box (${question2})`, /^Remove 1 shape from this chat's board: "Cache"\?$/.test(question2 ?? ''), question2 ?? '');

		const deniedState = await saved(a);

		check(`${label}: Deny left the board as it was: nothing deleted (${deniedState?.filter((e) => e.isDeleted).length} deleted)`, Boolean(deniedState) && deniedState.every((e) => !e.isDeleted));
		await second.click();

		// ---- the end state
		check(`${label}: the model was asked 5 times (read, edit, clear, remove, answer)`, await until(() => asked.filter((r) => r.names.some((n) => n.startsWith('board_'))).length === 5, 30000), JSON.stringify(asked.map((r) => r.step)));

		const read = asked.find((r) => r.step === 1)?.results[0] ?? '';

		check(`${label}: board_read gave the model the board as fenced text with ids`, read.includes('The board has ') && read.includes('[s2]') && read.includes('Step'), read.slice(0, 160));
		check(`${label}: board_edit reported what it did`, (asked.find((r) => r.step === 2)?.results[1] ?? '').includes('added box cache'));
		check(`${label}: Deny told the model the call was not run (it did not delete anything)`, /denied by the user/i.test(asked.find((r) => r.step === 3)?.results[2] ?? ''), asked.find((r) => r.step === 3)?.results[2]);
		check(`${label}: board_remove removed one thing`, (asked.find((r) => r.step === 4)?.results[3] ?? '').includes('removed 1'), asked.find((r) => r.step === 4)?.results[3]);

		const edited = asked.find((r) => r.step === 2)?.state;

		if (!phone) check(`${label}: the open board drew the model's box at once (${before} -> ${edited?.shapes} things when the clear was asked)`, edited.shapes >= before + 2, JSON.stringify(edited));

		const end = await until(async () => {
			const els = (await saved(a)) ?? [];

			return !els.some((e) => e.id === 'cache' && e.isDeleted !== true) && els.some((e) => e.customData?.by === 'model' && e.customData?.kind === 'note');
		}, 15000);

		check(`${label}: the saved file no longer has the box the model removed, and keeps the note it added (marked as the model's)`, end);
		check(`${label}: the starter shapes are untouched by the Deny and the one removal`, ((await saved(a)) ?? []).filter((e) => /^(s\d|ar\d)/.test(e.id)).every((e) => !e.isDeleted));
		check(`${label}: the page offered all three board tools in the chat with a board`, ['board_read', 'board_edit', 'board_remove'].every((n) => asked[0]?.names.includes(n)), asked[0]?.names.join());

		// ---- the user's message carried the card (the board, in words)
		const carried = () => messages(a).then((all) => all.filter((m) => m.role === 'user').flatMap((m) => m.extra ?? []).find((e) => e.quote?.startsWith('Board:')));

		if (!phone) check(`${label}: the message carried the Get feedback card (${(await carried())?.quote?.slice(0, 40)})`, await until(async () => Boolean(await carried()), 10000));

		if (!phone) await page.screenshot({ path: path.join(SHOTS, `whiteboard-model-${width}-done.png`) });

		// ---- a chat with no board is not offered the board's tools
		asked.length = 0;
		probe = async () => ({});
		await go(`#/chat/${b}`, true);
		await send('hello there');
		await until(() => asked.some((r) => r.step >= SCRIPT.length), 30000); // chat b's run is over: nothing of it can land in the next section
		check(`${label}: a chat with no board is not offered the board's tools, only board_show, which opens one (${asked[0]?.names.length} tools offered)`, asked.length > 0 && !asked[0].names.some((n) => n.startsWith('board_') && n !== 'board_show'), asked[0]?.names.join());
		check(`${label}: no horizontal overflow at the end (${await overflow()}px)`, (await overflow()) <= 0);

		// ---- the levels in the real app, on the SAVED file (a chat whose Board tab is closed): Blocked, Needs approval, and the person's own shapes
		const c = await seed(`c${label}`);
		const layout = (await (await fetch(`${STORE}/api/board/templates/flowchart`)).json()).layout;

		await fetch(`${STORE}/api/chats/${c}/board`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-margin-ui': token }, body: JSON.stringify(layout) });
		check(`${label}: board_read Blocked and board_edit Needs approval are saved (${await setLevels(token, { board_read: 'blocked', board_edit: 'ask' })})`, true);

		SCRIPT = [
			() => ['board_read', {}],
			() => ['board_edit', { operations: [{ id: 'p2', kind: 'box', label: 'Cache', op: 'add', x: 420, y: 320 }] }],
			() => ['board_edit', { operations: [{ id: 's2', label: '', op: 'relabel' }] }],
			() => ['board_edit', { operations: [{ id: 's2', label: '', op: 'relabel' }] }],
			() => ['board_edit', { operations: [{ id: 'p2', label: 'Cache 2', op: 'relabel' }] }]
		];
		asked.length = 0;
		probe = async (step) => {
			// from the third call on the edit tool is Always allow again (and reading too): what still asks is a change to the person's own shape, at board_remove's level
			if (step === 2) await setLevels(token, { board_read: 'allow', board_edit: 'allow' });

			return { card: await page.getByTestId('permission-deny').count(), step };
		};
		await go(`#/chat/${c}`, true);
		await send('Tidy my board.');

		check(`${label}: Needs approval on board_edit shows a card for an add`, await page.getByTestId('permission-allow-once').waitFor({ timeout: 60000 }).then(() => true, () => false));
		await page.getByTestId('permission-allow-once').click();

		check(`${label}: changing the person's own shape asks too, and the card names how many (${await (async () => { await page.getByTestId('permission-deny').waitFor({ timeout: 60000 }).catch(() => undefined); return (await page.getByTestId('permission-question').count()) ? await page.getByTestId('permission-question').first().textContent() : ''; })()})`, /^Change 1 of your shape/.test((await page.getByTestId('permission-question').count()) ? ((await page.getByTestId('permission-question').first().textContent()) ?? '') : ''));
		await page.getByTestId('permission-deny').click();
		check(`${label}: Deny left the person's label alone`, await until(async () => asked.filter((r) => r.names.some((n) => n.startsWith('board_'))).length >= 4, 30000) && ((await saved(c)) ?? []).filter((e) => e.id === 's2t').every((e) => !e.isDeleted));
		check(`${label}: the same change asks again and runs once allowed`, await page.getByTestId('permission-allow-once').waitFor({ timeout: 60000 }).then(() => true, () => false));
		await page.getByTestId('permission-allow-once').click();
		check(`${label}: after Allow once the label is taken off`, await until(async () => ((await saved(c)) ?? []).some((e) => e.id === 's2t' && e.isDeleted), 20000));
		check(`${label}: changing what the model added needed no card`, await until(() => asked.filter((r) => r.names.some((n) => n.startsWith('board_'))).length >= 6, 30000) && asked.find((r) => r.step === 5)?.state?.card === 0);

		const final = (await saved(c)) ?? [];
		const file = JSON.parse((await (await fetch(`${STORE}/api/chats/${c}/board`)).json()).text);

		check(`${label}: the model's own box was reworded (and still has its text style)`, final.some((e) => e.containerId === 'p2' && e.text === 'Cache 2' && !e.isDeleted));
		check(`${label}: the file records which shapes the model made (modelIds has p2, not the starter shapes)`, Array.isArray(file.modelIds) && file.modelIds.includes('p2') && !file.modelIds.includes('s2'), JSON.stringify(file.modelIds));
		check(`${label}: a Blocked tool is not offered (board_read left out of the list, the other two kept)`, asked.length > 0 && !asked[0].names.includes('board_read') && asked[0].names.includes('board_edit'), asked[0]?.names.join());
		check(`${label}: and a call to it anyway (a list frozen before the block) is refused in words`, /blocked in Connectors|Unknown tool/.test(asked.find((r) => r.step === 1)?.results[0] ?? ''), asked.find((r) => r.step === 1)?.results[0]);
		// the tool list of a run is fixed when it starts, so a level changed now is tried in a new message: reading on Needs approval asks, and runs once allowed
		await setLevels(token, { board_read: 'ask', board_edit: 'allow' });
		SCRIPT = [...SCRIPT, () => ['board_read', {}]];
		asked.length = 0;
		await go(`#/chat/${c}`, true); // the page learns the new level when it loads (a tool that was Blocked is not known to it until then)
		await send('Look again.');
		check(`${label}: board_read on Needs approval shows a card, and runs once allowed`, await page.getByTestId('permission-allow-once').waitFor({ timeout: 60000 }).then(() => true, () => false));
		await page.getByTestId('permission-allow-once').click();
		check(`${label}: the allowed read gave the model the board`, await until(() => asked.some((r) => (r.results[5] ?? '').includes('The board has')), 30000), JSON.stringify(asked.map((r) => r.results.length)));
		await until(() => asked.some((r) => r.step === 6), 30000);
		await setLevels(token, { board_read: 'allow', board_edit: 'blocked' });
		asked.length = 0;
		await go(`#/chat/${c}`, true);
		await send('One more look.');
		check(`${label}: board_edit Blocked is left out of the list (reading and removing stay offered)`, await until(() => asked.length > 0, 30000) && !asked[0].names.includes('board_edit') && asked[0].names.includes('board_read') && asked[0].names.includes('board_remove'), asked[0]?.names.join());
		await setLevels(token, { board_read: 'allow', board_edit: 'allow' });
		SCRIPT = MAIN_SCRIPT;
		probe = async () => ({});

		// ---- "Allow removals in this chat" (C-420): the card's third button, the line above the message box, the rest of that chat with no card, Ask again, another chat asks, Blocked still wins
		{
			const h = await seed(`h${label}`);
			const i = await seed(`i${label}`);
			const rm = (...ids) => () => ['board_remove', { ids }];
			const S = [rm('ar1'), rm('ar2'), rm('s3'), rm('s1'), rm('s2'), rm('s3')];
			const deleted = async (conv, one) => ((await saved(conv)) ?? []).some((e) => e.id === one && e.isDeleted);
			const idle = async () => { await until(() => asked.some((r) => r.step >= SCRIPT.length), 30000); await page.waitForTimeout(500); };
			const line = () => page.getByTestId('board-removals-line');
			const grant = page.getByTestId('permission-allow-removals-chat');
			const putBoard = (conv) => fetch(`${STORE}/api/chats/${conv}/board`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-margin-ui': token }, body: JSON.stringify(layout) });

			for (const conv of [h, i]) await putBoard(conv);

			await setLevels(token, { board_edit: 'allow', board_read: 'allow', board_remove: 'ask' });
			probe = async () => ({});
			await go(`#/chat/${h}`, true);
			SCRIPT = S.slice(0, 2);
			asked.length = 0;
			await send('Clean up the arrows.');

			check(`${label}: the removal card has a third button, Allow removals in this chat`, await grant.waitFor({ timeout: 60000 }).then(() => true, () => false));

			const box = await grant.boundingBox();

			check(`${label}: the third button is on screen${width < 768 ? ' and at least 44px tall' : ''} (${Math.round(box?.height ?? 0)}px)`, Boolean(box) && box.x >= 0 && box.x + box.width <= width && (width >= 768 || box.height >= 44));
			check(`${label}: no horizontal overflow with the three-button card up (${await overflow()}px)`, (await overflow()) <= 0);
			await grant.click();
			check(`${label}: after the third button the first arrow is gone, and the second removal ran with no second card`, await until(async () => (await deleted(h, 'ar1')) && (await deleted(h, 'ar2')), 30000) && (await page.getByTestId('permission-deny').count()) === 0);
			await idle();

			// the line above the message box says the grant is on, with the Board tab closed, at every width
			check(`${label}: the line "Removals allowed in this chat" shows above the message box with the Board tab closed (a status region)`, (await line().count()) === 1 && (await line().getAttribute('role')) === 'status' && (await page.getByTestId('board').count()) === 0);

			const ask = await page.getByTestId('board-removals-ask-again').boundingBox();
			const lineBox = await line().boundingBox();

			check(`${label}: the line and Ask again fit the screen${width < 768 ? ' and Ask again is at least 44px tall' : ''} (${Math.round(ask?.height ?? 0)}px, no overflow ${await overflow()}px)`, Boolean(ask) && Boolean(lineBox) && lineBox.x >= 0 && lineBox.x + lineBox.width <= width && ask.x + ask.width <= width && (width >= 768 || ask.height >= 44) && (await overflow()) <= 0);
			check(`${label}: Ask again says what it does for a screen reader`, (await page.getByTestId('board-removals-ask-again').getAttribute('aria-label')) === 'Ask again before removing shapes');

			// Blocked wins over the grant: the gate's own refusal, no card, and the box stays
			await setLevels(token, { board_remove: 'blocked' });
			SCRIPT = S.slice(0, 3);
			asked.length = 0;
			await send('Remove the last box.');
			await idle();

			const refused = asked.find((r) => r.step === 3)?.results[2] ?? '';

			check(`${label}: with the grant on, a Blocked board_remove is refused by the Connectors gate itself, with no card, and the box stays`, /^'board_remove' is blocked in Connectors, so it was not run\./.test(refused) && !(await deleted(h, 's3')) && (await page.getByTestId('permission-deny').count()) === 0, refused.slice(0, 100));

			// the level is back to Needs approval and the grant is still on: another message in the SAME chat removes with no card
			await setLevels(token, { board_remove: 'ask' });
			SCRIPT = S.slice(0, 4);
			asked.length = 0;
			await send('Remove the first box.');
			check(`${label}: the grant lasts for the rest of the chat: a later message removes with no card`, await until(async () => deleted(h, 's1'), 30000) && (await page.getByTestId('permission-deny').count()) === 0);
			await idle();

			// Ask again ends it: the line is gone and the next removal asks
			await page.getByTestId('board-removals-ask-again').click();
			check(`${label}: Ask again takes the line away`, await until(async () => (await line().count()) === 0, 5000));
			SCRIPT = S.slice(0, 5);
			asked.length = 0;
			await send('Remove the second box.');
			check(`${label}: after Ask again the next removal asks (with the third button again)`, await grant.waitFor({ timeout: 60000 }).then(() => true, () => false) && !(await deleted(h, 's2')));
			await grant.click(); // grant it again for the chat switch below
			await until(async () => deleted(h, 's2'), 30000);
			await idle();
			check(`${label}: the line is back after the new answer`, (await line().count()) === 1);

			// another chat asks, and so does this one after the person has been away
			await inApp(`#/chat/${i}`);
			check(`${label}: the line belongs to the first chat: it is gone in the other one`, (await line().count()) === 0);
			SCRIPT = [rm('s3')];
			asked.length = 0;
			await send('Clean up the last box.');
			check(`${label}: another chat asks, with the third button on its card`, await grant.waitFor({ timeout: 60000 }).then(() => true, () => false));
			await page.getByTestId('permission-deny').click();
			await idle();
			check(`${label}: Reject in the other chat left its box`, !(await deleted(i, 's3')));
			await inApp(`#/chat/${h}`);
			SCRIPT = S;
			asked.length = 0;
			await send('And the last box.');
			check(`${label}: back in the first chat after switching, the removal asks again`, await grant.waitFor({ timeout: 60000 }).then(() => true, () => false));
			check(`${label}: and the line is gone (the grant ended with the switch)`, (await line().count()) === 0);
			await page.getByTestId('permission-deny').click();
			await idle();
			check(`${label}: and Reject left the box`, !(await deleted(h, 's3')));
			SCRIPT = MAIN_SCRIPT;

			// the grant belongs to the chat that made the call, never the chat on screen: chat j's model turn is HELD while the person answers chat k's card
			{
				const j = await seed(`j${label}`);
				const k = await seed(`k${label}`);
				const firstOf = (conv) => `hello ${labelOf.get(conv)}`;
				let release = () => undefined;

				for (const conv of [j, k]) await putBoard(conv);

				HOLD.set(firstOf(j), { hit: false, promise: new Promise((r) => { release = r; }) });
				PER_CHAT.set(firstOf(j), [rm('s3')]);
				PER_CHAT.set(firstOf(k), [rm('s1')]);
				await go(`#/chat/${j}`, true);
				asked.length = 0;
				await send('Clean up the last box.');
				check(`${label}: chat j's model turn is held while it waits`, await until(() => HOLD.get(firstOf(j)).hit, 30000));
				await inApp(`#/chat/${k}`);
				await send('Clean up the first box.');
				check(`${label}: chat k shows its removal card, with the third button`, await grant.waitFor({ timeout: 60000 }).then(() => true, () => false));
				await grant.click();
				check(`${label}: k's removal ran and the line shows for k`, await until(async () => deleted(k, 's1'), 30000) && (await line().count()) === 1);
				release();
				await page.waitForTimeout(4000); // j's model now calls board_remove for s3 while k is on screen with its grant on
				check(`${label}: j's call did NOT run on k's grant: j's saved file still has s3`, !(await deleted(j, 's3')));
				await inApp(`#/chat/${j}`);
				check(`${label}: j has its own pending card (it asked, the grant was not j's)`, await page.getByTestId('permission-deny').waitFor({ timeout: 30000 }).then(() => true, () => false));
				await page.getByTestId('permission-deny').click();
				await until(() => asked.filter((r) => r.step >= 1).length >= 1, 20000);
				check(`${label}: Reject left j's box`, !(await deleted(j, 's3')));
				HOLD.delete(firstOf(j));
				PER_CHAT.delete(firstOf(j));
				PER_CHAT.delete(firstOf(k));
			}

			probe = async () => ({});
		}

		// ---- a tool call that lands while the Board tab is closing (desktop widths: a phone has no tab): both the drawing's change and the call's are in the file
		if (!phone) {
			const e = await seed(`e${label}`);

			await fetch(`${STORE}/api/chats/${e}/board`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-margin-ui': token }, body: JSON.stringify(layout) });
			await go(`#/chat/${e}`, true);
			await composer().click();
			await page.keyboard.type('/board');
			await page.keyboard.press('Enter');
			await ready();
			SCRIPT = [
				() => ['board_edit', { operations: [{ id: 'rc1', kind: 'box', label: 'One', op: 'add', x: 420, y: 500 }] }],
				() => ['board_edit', { operations: [{ id: 'rc2', kind: 'box', label: 'Two', op: 'add', x: 620, y: 500 }] }]
			];
			asked.length = 0;
			probe = async (step) => {
				// the tab closes right after the first call changed the open drawing and before the model's second call: the second lands while the board is closing
				if (step === 1) await closeTab();

				return { step };
			};
			await send('Add two boxes.');
			check(`${label}: both boxes are in the saved file after the tab closed in between`, await until(async () => { const els = (await saved(e)) ?? []; return ['rc1', 'rc2'].every((i) => els.some((x) => x.id === i && !x.isDeleted)); }, 30000), JSON.stringify(((await saved(e)) ?? []).map((x) => x.id)));
			SCRIPT = MAIN_SCRIPT;
			probe = async () => ({});
		}

		// ---- board_show: the model opens the Board tab itself (tab closed), then edits the LIVE board
		{
			const g = await seed(`g${label}`);

			await fetch(`${STORE}/api/chats/${g}/board`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-margin-ui': token }, body: JSON.stringify(layout) });
			await go(`#/chat/${g}`, true);
			SCRIPT = [
				() => ['board_show', {}],
				() => ['board_edit', { operations: [{ id: 'sh1', kind: 'box', label: 'Shown', op: 'add', x: 420, y: 500 }] }],
				() => ['board_hide', {}],
				() => ['board_read', {}]
			];
			asked.length = 0;
			// the state is taken when the model comes back after board_edit (step 2): the board is still open then, and board_hide is the next call
			probe = async (step) => ({ step, active: phone || !(await page.getByTestId('side-strip').count()) ? '' : await activeTab(page), shapes: step === 2 && (await page.getByTestId('board').count()) ? await shapes() : null, tabs: phone || !(await page.getByTestId('side-strip').count()) ? [] : await openTabs(page) });
			await send('Show me the board and add a box.');
			check(`${label}: board_show was offered to the chat`, await until(() => asked.some((r) => r.names.includes('board_show')), 30000), asked.map((r) => r.names.length).join());
			await until(() => asked.filter((r) => r.names.some((n) => n.startsWith('board_'))).length >= 5, 30000);

			const shown = asked.find((r) => r.step === 1)?.results[0] ?? '';

			if (phone) {
				check(`${label}: on a phone board_show says plainly there is no side panel (${shown.slice(0, 50)})`, /no side panel/.test(shown));
			} else {
				check(`${label}: before the call no Board tab was open (${asked.find((r) => r.step === 0)?.state?.tabs})`, !(asked.find((r) => r.step === 0)?.state?.tabs ?? []).includes('board'));
				check(`${label}: board_show answered "Board opened." (${shown.slice(0, 40)})`, shown.startsWith('Board opened'));

				const open = asked.find((r) => r.step === 2)?.state;

				check(`${label}: the Board tab was open and on show after board_show (${open?.tabs}, ${open?.active})`, (open?.tabs ?? []).includes('board') && open?.active === 'board');
				check(`${label}: the next board_edit landed on the live board (it showed the box at once: ${open?.shapes} things)`, (open?.shapes ?? 0) >= 10);
				check(`${label}: and the saved file has the box`, await until(async () => ((await saved(g)) ?? []).some((x) => x.id === 'sh1' && !x.isDeleted), 15000));
			}

			// ---- board_hide: the model closes the Board tab; the drawing stays saved and the other board tools use the saved file
			const hidden = asked.find((r) => r.step === 3)?.results[2] ?? '';
			const afterRead = asked.find((r) => r.step === 4)?.results[3] ?? '';

			check(`${label}: board_hide was offered to the chat`, asked.some((r) => r.names.includes('board_hide')), asked[0]?.names.join());

			if (phone) {
				check(`${label}: on a phone board_hide says plainly there is no side panel (${hidden.slice(0, 50)})`, /no side panel/.test(hidden));
			} else {
				check(`${label}: board_hide answered "Board closed. The drawing is saved." (${hidden.slice(0, 50)})`, hidden.startsWith('Board closed. The drawing is saved.'));
				check(`${label}: the Board tab is gone (${(await openTabs(page)).join(',')})`, !(await openTabs(page)).includes('board') && (await board().count()) === 0);
				check(`${label}: the saved file still has the model's edit after the hide`, ((await saved(g)) ?? []).some((x) => x.id === 'sh1' && !x.isDeleted));
				check(`${label}: no horizontal overflow after the hide (${await overflow()}px)`, (await overflow()) <= 0);
			}

			check(`${label}: board_read after the hide read the saved board, with the model's box`, afterRead.includes('The board has') && afterRead.includes('Shown'), afterRead.slice(0, 120));

			SCRIPT = MAIN_SCRIPT;
			probe = async () => ({});
		}
	}
} catch (error) {
	console.log('FAIL', error, JSON.stringify(asked.map((r) => [r.step, r.names?.length, r.results?.map((x) => x.slice(0, 80))])));
	await app.firstWindow().then(async (w) => console.log('toasts:', await w.locator('[data-sonner-toast]').allTextContents(), '| messages:', JSON.stringify((await (await fetch(`${STORE}/api/messages`)).json()).filter((m) => m.convId === made[0]).map((m) => [m.role, m.type, m.content.slice(0, 60)])))).catch(() => undefined);
	await app.firstWindow().then((w) => w.screenshot({ path: path.join(SHOTS, 'whiteboard-model-failed.png') })).catch(() => undefined);
	results.push(false);
} finally {
	await app.close();

	for (const conv of made) {
		await post('/api/messages/delete-where', { field: 'convId', op: 'eq', value: conv });
		await post('/api/conversations/delete', { ids: [conv] });
	}

	fs.rmSync(profile, { recursive: true, force: true });
}

const passed = results.filter(Boolean).length;

console.log(`${passed}/${results.length}`);
process.exit(passed === results.length ? 0 : 1);
