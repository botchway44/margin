// What the UI sends the model, recorded from the REAL app (C-436 S0b, the agent-core-cli plan (not in this repo) section 3 and 5): the real Electron app off screen, on a
// THROWAWAY stack (helpers/stack-scripted.mjs: its own store, data folder, ports, the real tool server, a scripted model; never :8123 / :8124 / ~/.margin).
// Only the model is scripted: page.route on /v1/chat/completions records every request body and answers from a script (as annotate-image.mjs does), and on
// POST /api/summarize it writes the compaction summary. Title requests are answered and not recorded; the pre-encode request (n_predict 0, only with its setting on) is recorded as `preEncodes`.
// Five chats, each typed into the real message box at 1440 wide:
//   new-chat         a new chat: the default principles, the notes, the whole default tool list, the classic body fields
//   tool-round       a chat of earlier turns (about an invoice, so the notebook and the chat search find them): one model turn calls notebook_search, search_chats and read_file (all real, against the store and the tool
//                    server), the second request carries the three results
//   pins-chat        a chat with two pins: the pins block with its fence token, then a pin removed and one added, told on the next message (a second token)
//   pre-encode       a chat with the pre-encode setting on: the request the app sends after the reply to warm the server's cache
//   auto-compaction  a seeded long chat (~24k tokens in a 32k window): the real auto-compaction runs (summary scripted), the store writes the episode, and the
//                    request that follows carries the framed summary with its ledger and manifest
// It writes desktop/test/golden/requests/<name>.json with `--record`, and COMPARES otherwise (a mismatch fails with the first differing path and both values;
// the file is never rewritten by a normal run). Only what must vary between runs is normalised (helpers/request-normalise.mjs), and the spec fails on anything
// that still looks like a value of this run, so new variation is found and never hidden in a golden.
// Run: cd ui/apps/chat && npm run build, then  node desktop/test/request-golden.mjs [--record]   (needs `uv`, `llama-server`; one spec at a time)
import './helpers/utc-flag.mjs';
import { electron } from './helpers/launch.mjs';
import { leftovers, normaliser } from './helpers/request-normalise.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack-scripted.mjs';
import { setViewport } from './helpers/window.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fetchPageToken } from './helpers/page-token.mjs';
import { answerBody, firstDifference, llamaServerVersion, longText, pinnedHeaders, seeder, SOURCES, topics } from './helpers/request-golden-kit.mjs';

const dir = path.resolve(import.meta.dirname, '..');
const GOLDEN = path.join(import.meta.dirname, 'golden/requests');
const RECORD = process.argv.includes('--record');
// RG_ONLY=tool-round,pins-chat runs only those chats (for working on one); a full run, the only one that counts, runs all five
const ONLY = process.env.RG_ONLY?.split(',');
const want = (name) => !ONLY || ONLY.includes(name);
const post = (p, body) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const get = async (p) => (await fetch(STORE + p)).json();
const seed = seeder(post);
const results = [];
const check = (name, ok, detail = '') => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : detail));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms, what) => { for (let t = 0; t < ms; t += 500) { if (await fn()) return true; await sleep(500); } console.log('timed out waiting for', what); return false; };
// ---- the scripted model
const state = { answers: [], completions: [], preEncodes: [], summaries: [] };
// what the app does after a reply and the next message must not outrun: the notebook sync, the notebook summary and the pin watcher (store calls), counted open and done
const after = { open: 0, sync: 0 };
const afterWork = (url) => url.startsWith(STORE) && /\/api\/(notebook\/sync|notebook\/summarize|pins\/observe)$/.test(new URL(url).pathname);
const badBodies = [];
// a request body that is not JSON is recorded as a failure (the check at the end), never dropped
const jsonOf = (req) => {
	const text = req.postData() || '{}';

	try {
		return JSON.parse(text);
	} catch (error) {
		badBodies.push(`${req.method()} ${req.url()}: ${error.message}`);

		return {};
	}
};
const LLAMA_SERVER = llamaServerVersion();

// the page is ready when it has asked the tool server, the model's properties and the store's connector list (the notes it builds a request from),
// has read the model state and has a message box that takes text: not after a fixed wait (a loaded machine would send the first request early)
async function openChat(page, startAt) {
	const loaded = Promise.all([
		page.waitForResponse((r) => r.url() === `${UI}/tools` && r.request().method() === 'GET', { timeout: 60000 }),
		page.waitForResponse((r) => r.url().startsWith(`${UI}/props`), { timeout: 60000 }),
		page.waitForResponse((r) => r.url() === `${STORE}/api/connectors`, { timeout: 60000 }),
		page.waitForResponse((r) => r.url() === `${STORE}/api/models/state`, { timeout: 60000 })
	]);

	await page.evaluate((h) => { location.hash = h; location.reload(); }, startAt);
	await loaded;
	const box = page.getByRole('textbox');

	await box.waitFor({ state: 'visible', timeout: 60000 });
	const ready = await until(async () => await box.isEditable(), 60000, 'the message box to take text');

	check(`the page was ready (tools, model properties, connectors and model state read; message box open) at ${startAt}`, ready);

	return box;
}

async function scenario(page, { name, startAt, steps, answers }) {
	state.answers = answers;
	state.completions = [];
	state.summaries = [];
	state.preEncodes = [];
	const before = new Set((await get('/api/conversations')).map((c) => c.id));
	const box = await openChat(page, startAt);

	for (const step of steps) {
		if (step.before) await step.before();
		await box.click();
		await box.fill(step.text);
		const syncedBefore = after.sync;

		await page.keyboard.press('Enter');
		const done = await until(async () => state.completions.length >= step.expected && (await get('/api/messages')).some((m) => m.role === 'assistant' && m.content === step.final), 120000, `${name}: the answer "${step.final}"`);

		if (!done) {
			// say what the app did instead, so a failed run explains itself
			const ids = (await get('/api/conversations')).filter((c) => !before.has(c.id) || c.id === startAt.split('/').pop()).map((c) => c.id);

			for (const m of (await get('/api/messages')).filter((x) => ids.includes(x.convId)).slice(-6)) console.log('   ', m.role, String(m.content).slice(0, 160).replace(/\n/g, ' '));
			console.log('    the page says:', (await page.locator('body').innerText()).slice(-400).replace(/\n/g, ' | '));
		}
		check(`${name}: the scripted model was called ${step.expected} time(s) in all and the answer was saved`, done && state.completions.length === step.expected, `got ${state.completions.length} calls`);
		// the after-reply work lands before the next message or the removal: the notebook is synced and no sync, summary or pin watch is still open
		const settled = await until(async () => after.sync > syncedBefore && after.open === 0 && (!step.preEncode || state.preEncodes.length >= 1), 30000, `${name}: the after-reply work`);

		check(`${name}: the after-reply work (notebook sync${step.preEncode ? ', pre-encode' : ''}) finished`, settled);
	}

	return (await get('/api/conversations')).filter((c) => !before.has(c.id)).map((c) => c.id);
}

// the chats are removed through the store; the folders of a chat sit in the stack's temp folder, which is removed when the spec ends
async function remove(convIds) {
	for (const convId of convIds) {
		await post('/api/messages/delete-where', { field: 'convId', op: 'eq', value: convId });
		await post('/api/conversations/delete', { ids: [convId] });
	}
}

function golden(name, title, normalise) {
	// the headers the app itself sets (helpers/request-golden-kit.mjs pinnedHeaders), normalised like the rest
	const recorded = (list) => list.map((c) => ({ headers: pinnedHeaders(c.headers), body: c.body }));
	const body = normalise.value({ preEncodes: recorded(state.preEncodes), requests: recorded(state.completions), summaries: state.summaries });
	// the header says where the golden came from; it is NOT compared (the installed llama-server decides the server tools and read_file's text)
	const header = { scenario: name, title, llamaServer: LLAMA_SERVER, sources: SOURCES };
	const text = `${JSON.stringify({ header, ...body }, null, 2)}\n`;
	const file = path.join(GOLDEN, `${name}.json`);
	const loose = leftovers(text);

	check(`${name}: nothing of this run is left in the recorded requests after normalising`, loose.length === 0, loose.slice(0, 5).join(' | '));

	if (RECORD) {
		fs.mkdirSync(GOLDEN, { recursive: true });
		fs.writeFileSync(file, text);
		console.log('recorded', path.relative(process.cwd(), file), text.length, 'characters, llama-server', LLAMA_SERVER);

		return;
	}

	if (!fs.existsSync(file)) return check(`${name}: the golden exists (run with --record, read the diff, commit it)`, false);

	const { header: keptHeader, ...kept } = JSON.parse(fs.readFileSync(file, 'utf8'));
	const same = JSON.stringify(kept) === JSON.stringify(body);

	if (!same && keptHeader?.llamaServer !== LLAMA_SERVER) {
		console.log(`NOTE: this golden was recorded with llama-server "${keptHeader?.llamaServer}", and the installed one is "${LLAMA_SERVER}". The server tool definitions and the text of its tools can differ between the two: if the difference below is in the tools, record again with the installed version (--record) and read the diff.`);
	}
	check(`${name}: the requests equal the golden byte for byte`, same, firstDifference(kept, body));
}

// ---- the run
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
const stackRoot = path.dirname(DATA);

try {
	const page = await app.firstWindow();

	await page.waitForURL(UI_RE, { timeout: 60000 });
	page.on('request', (r) => { if (afterWork(r.url())) { after.open++; if (r.url().endsWith('/api/notebook/sync')) after.sync++; } });
	for (const done of ['requestfinished', 'requestfailed']) page.on(done, (r) => { if (afterWork(r.url())) after.open--; });
	await page.route('**/v1/chat/completions', async (route) => {
		const req = route.request();

		if (req.method() !== 'POST') return route.continue();
		const body = jsonOf(req);

		if (body.n_predict === 0) {
			// the pre-encode the app sends after a reply when the setting is on (stores/chat preEncodeBranch): recorded, answered with the timings llama-server gives
			state.preEncodes.push({ body, headers: req.headers() });

			return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ timings: { cache_n: 0, prompt_n: 10 } }) });
		}
		// the title the app asks for after a first answer: a plain (not streamed) one-message request
		if (body.stream !== true) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content: 'A scripted title' }, finish_reason: 'stop' }] }) });
		state.completions.push({ body, headers: req.headers() });
		const answer = state.answers[state.completions.length - 1] ?? { say: 'ok' };

		await route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: answerBody(answer) });
	});
	await page.route('**/api/summarize', async (route) => {
		const req = route.request();

		if (req.method() !== 'POST') return route.continue();
		state.summaries.push(jsonOf(req));
		await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ model: 'scripted-summary', summary: 'Summary of the earlier talk: the person asked about harbours, beekeeping, volcanoes and more; each was explained in careful detail.' }) });
	});
	await setViewport(app, page, 1440, 900, 600);

	const places = () => ({ data: DATA, stack: stackRoot, store: STORE, tmp: [profile], ui: UI });

	// 1. a new chat
	if (want('new-chat')) {
		const made = await scenario(page, { name: 'new-chat', startAt: '#/', answers: [{ say: 'A heat pump moves heat instead of making it.' }], steps: [{ text: 'Explain how a heat pump works.', expected: 1, final: 'A heat pump moves heat instead of making it.' }] });

		golden('new-chat', 'A new chat typed into the real message box: the default principles, the notes, the default tool list, the classic body fields', normaliser(places()));
		await remove(made);
	}

	// 2. a tool round in a chat that already has turns (its notebook is read back from the store's own copy of the chat)
	if (want('tool-round')) {
		// the store gives every chat a workspace of its own, and search_chats looks only inside the asking chat's workspace: so the hit is in this chat's own earlier turns (include_current)
		const own = await seed('zz-golden-tool-round', [['user', 'Please note: the invoice total for the stationery order is 1,240 cedis.'], ['assistant', 'Noted: the invoice total for the stationery order is 1,240 cedis, paid on the 4th.']]);
		// the file is in the chat's own folder, so the read needs no approval card (a path outside it asks first)
		const work = (await (await post('/api/chatfolder', { convId: own })).json()).path;

		fs.writeFileSync(path.join(work, 'notes.txt'), '1. paper\n2. ink\n3. stamps\n');

		const answers = [
			{ calls: [{ name: 'notebook_search', args: { query: 'invoice' } }, { name: 'search_chats', args: { by_matches: ['invoice total'], include_current: true } }, { name: 'read_file', args: { path: path.join(work, 'notes.txt') } }] },
			{ say: 'The invoice total was 1,240 cedis, and notes.txt lists paper, ink and stamps.' }
		];

		await scenario(page, { name: 'tool-round', startAt: `#/chat/${own}`, answers, steps: [{ text: 'What did we decide about the invoice, and what is in notes.txt?', expected: 2, final: answers[1].say }] });
		golden('tool-round', 'A tool round in a chat with earlier turns about an invoice: notebook_search, search_chats (include_current) and read_file in one model turn, then the second request with the three results', normaliser(places()));
		await remove([own]);
	}

	// 3. a long chat: the real auto-compaction, then the request that follows it
	if (want('auto-compaction')) {
		const rows = topics.map((t, i) => [i % 2 === 0 ? 'user' : 'assistant', (i % 2 === 0 ? `Tell me about ${t}. ` : '') + longText(t)]);
		const long = await seed('zz-golden-auto-compaction', rows);

		await scenario(page, { name: 'auto-compaction', startAt: `#/chat/${long}`, answers: [{ say: 'pong' }], steps: [{ text: 'Reply with only the word pong.', expected: 1, final: 'pong', preEncode: true }] });
		const saved = (await get('/api/messages')).filter((m) => m.convId === long && m.type === 'compaction' && m.content.trim());

		check('auto-compaction: the app compacted by itself (a compaction node with the scripted summary was saved)', saved.length === 1 && saved[0].content.includes('Summary of the earlier talk'), `${saved.length} node(s)`);
		check('auto-compaction: the summary writer was asked once', state.summaries.length === 1, `${state.summaries.length}`);
		golden('auto-compaction', 'A long chat over the auto-compact point: the real compaction (scripted summary writer; the app pre-encodes the compacted chat by itself), then the request that carries the framed summary, its ledger and manifest, and the kept steps', normaliser(places()));
		await remove([long]);
	}

	// 4. a chat with pins: the pins block in the system message (its fence token), then one pin added and one removed, told on the next message (a second token)
	if (want('pins-chat')) {
		const token = await fetchPageToken(STORE, UI);
		const pinCall = (action, body) => fetch(`${STORE}/api/pins/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-margin-ui': token }, body: JSON.stringify(body) });
		const own = await seed('zz-golden-pins', [['user', 'Plan the launch party.'], ['assistant', 'Sure: what is the budget?']]);

		for (const text of ['the budget is 48,500 cedis', 'the party is on Friday']) await pinCall('add', { conv: own, pin: { from: 'you', text } });
		const answers = [{ say: 'The budget is 48,500 cedis.' }, { say: 'The venue is the rooftop; the budget is unchanged.' }];
		const changePins = async () => {
			const { pins } = await get(`/api/pins?conv=${own}`);

			await pinCall('remove', { conv: own, id: pins.find((p) => p.text === 'the party is on Friday').id });
			await pinCall('add', { conv: own, pin: { from: 'you', text: 'the venue is the rooftop' } });
		};

		await scenario(page, { name: 'pins-chat', startAt: `#/chat/${own}`, answers, steps: [{ text: 'Remind me of the budget.', expected: 1, final: answers[0].say }, { before: changePins, text: 'And where is it?', expected: 2, final: answers[1].say }] });
		golden('pins-chat', 'A chat with two pins: the pins block (held, with its fence token) in the system message; then one pin removed and one added, told once on the next message in a note of its own (a second token)', normaliser(places()));
		await remove([own]);
	}

	// 5. the pre-encode: with "Pre-fill KV cache after response" on, the app re-sends the chat with n_predict 0 after a reply (the setting is off by default,
	// so only this chat turns it on, through the store's settings like approval.mjs does)
	if (want('pre-encode')) {
		const token = await fetchPageToken(STORE, UI);
		const setConfig = async (change) => {
			const config = JSON.parse(((await get('/api/prefs')).items ?? {})['Margin.config'] || '{}');

			change(config);
			await fetch(`${STORE}/api/prefs`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-margin-ui': token }, body: JSON.stringify({ key: 'Margin.config', value: JSON.stringify(config) }) });
		};
		const own = await seed('zz-golden-pre-encode', [['user', 'What is a heat pump?'], ['assistant', 'A machine that moves heat from one place to another.']]);
		const answers = [{ say: 'It uses a little power to move a lot of heat.' }];

		await setConfig((c) => { c.preEncodeConversation = true; });
		await scenario(page, { name: 'pre-encode', startAt: `#/chat/${own}`, answers, steps: [{ text: 'How does it save power?', expected: 1, final: answers[0].say, preEncode: true }] });
		check('pre-encode: the app sent exactly one pre-encode request (n_predict 0)', state.preEncodes.length === 1, `${state.preEncodes.length}`);
		golden('pre-encode', 'The pre-encode request: with the setting on, after the reply the app sends the whole chat again, with the tools, as n_predict 0', normaliser(places()));
		await setConfig((c) => { delete c.preEncodeConversation; });
		await remove([own]);
	}

	// 6. me/ notes: a known me/rules.md, progress.md and notes.md in the throwaway data folder; the page fetches them (GET /api/memory?conv=&window=) when the chat
	// opens and puts them in the system message. A second chat with "learningMemory" off shows the notes leave the request.
	const configOf = (token) => async (change) => {
		const config = JSON.parse(((await get('/api/prefs')).items ?? {})['Margin.config'] || '{}');

		change(config);
		await fetch(`${STORE}/api/prefs`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-margin-ui': token }, body: JSON.stringify({ key: 'Margin.config', value: JSON.stringify(config) }) });
	};

	if (want('me-notes') || want('me-notes-off')) {
		const setConfig = configOf(await fetchPageToken(STORE, UI));
		const meDir = path.join(DATA, 'me');

		fs.mkdirSync(meDir, { recursive: true });
		fs.writeFileSync(path.join(meDir, 'rules.md'), 'Rules (fixture): explain with a worked example first, then the rule. Keep answers under 120 words.\n');
		fs.writeFileSync(path.join(meDir, 'progress.md'), 'Progress (fixture): finished fractions and percentages; has not started ratios.\n');
		fs.writeFileSync(path.join(meDir, 'notes.md'), 'Notes (fixture): lives in Kumasi, studies in the evenings, prefers cedis in examples.\n');

		for (const [name, off] of [['me-notes', false], ['me-notes-off', true]]) {
			if (!want(name)) continue;
			const own = await seed(`zz-golden-${name}`, [['user', 'Can you help me with ratios?'], ['assistant', 'Yes: we can start with what a ratio compares.']]);
			const answers = [{ say: 'A ratio compares two amounts, like 2 cedis to 3 cedis.' }];

			await setConfig((c) => { if (off) c.learningMemory = false; else delete c.learningMemory; });
			await scenario(page, { name, startAt: `#/chat/${own}`, answers, steps: [{ text: 'Show me a first example.', expected: 1, final: answers[0].say }] });
			golden(name, off ? 'The same chat with the "learning memory" setting off: the me/ notes are not in the system message' : 'A seeded chat with known me/rules.md, progress.md and notes.md: the system message holds the intro, the three files labelled me/, and the note saying where they are', normaliser(places()));
			await setConfig((c) => { delete c.learningMemory; });
			await remove([own]);
		}

		fs.rmSync(meDir, { recursive: true, force: true });
	}

	// 7. reasoning in the history: assistant messages that carry their thinking (reasoningContent); sent back as reasoning_content, or left out with "Strip thinking"
	if (want('reasoning-on') || want('reasoning-off')) {
		const setConfig = configOf(await fetchPageToken(STORE, UI));

		for (const [name, exclude] of [['reasoning-on', false], ['reasoning-off', true]]) {
			if (!want(name)) continue;
			const own = await seed(`zz-golden-${name}`, [
				['user', 'Is 91 prime?'],
				['assistant', 'No: 91 is 7 times 13.', { reasoningContent: 'Try small primes: 2 no, 3 no, 5 no, 7 yes: 7 times 13 is 91.' }],
				['user', 'And 97?'],
				['assistant', 'Yes, 97 is prime.', { reasoningContent: 'Check 2, 3, 5, 7: none divide 97, and 11 squared is above 97.' }]
			]);
			const answers = [{ say: '101 is prime too.' }];

			await setConfig((c) => { if (exclude) c.excludeReasoningFromContext = true; else delete c.excludeReasoningFromContext; });
			await scenario(page, { name, startAt: `#/chat/${own}`, answers, steps: [{ text: 'Give me one more prime.', expected: 1, final: answers[0].say }] });
			golden(name, exclude ? 'Earlier assistant turns with their thinking, with "Strip thinking from previous messages" ON: no reasoning_content in the request' : 'Earlier assistant turns with their thinking, setting OFF: each assistant message is sent with its reasoning_content', normaliser(places()));
			await setConfig((c) => { delete c.excludeReasoningFromContext; });
			await remove([own]);
		}
	}
} finally {
	await app.close();
	for (const x of [profile]) fs.rmSync(x, { recursive: true, force: true });
}
check('every request body the page sent to the model or the summary writer was JSON', badBodies.length === 0, badBodies.join(' | '));
console.log(RECORD ? 'recorded: read the diff and commit it.' : `${results.filter(Boolean).length} of ${results.length} checks passed`);
process.exit(results.every(Boolean) ? 0 : 1);
