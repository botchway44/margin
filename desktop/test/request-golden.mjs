// What the UI sends the model, recorded from the REAL app (C-436 S0b, docs/plans/agent-core-cli.md section 3 and 5): the real Electron app off screen, on a
// THROWAWAY stack (helpers/stack-scripted.mjs: its own store, data folder, ports, the real tool server, a scripted model; never :8123 / :8124 / ~/.margin).
// Only the model is scripted: page.route on /v1/chat/completions records every request body and answers from a script (as annotate-image.mjs does), and on
// POST /api/summarize it writes the compaction summary. Pre-encode (n_predict 0) and title requests are answered and NOT recorded.
// Four chats, each typed into the real message box at 1440 wide:
//   new-chat         a new chat: the default principles, the notes, the whole default tool list, the classic body fields
//   tool-round       a chat of earlier turns (about an invoice, so the notebook and the chat search find them): one model turn calls notebook_search, search_chats and read_file (all real, against the store and the tool
//                    server), the second request carries the three results
//   pins-chat        a chat with two pins: the pins block with its fence token, then a pin removed and one added, told on the next message (a second token)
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
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fetchPageToken } from './helpers/page-token.mjs';

const dir = path.resolve(import.meta.dirname, '..');
const GOLDEN = path.join(import.meta.dirname, 'golden/requests');
const RECORD = process.argv.includes('--record');
const post = (p, body) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const get = async (p) => (await fetch(STORE + p)).json();
const results = [];
const check = (name, ok, detail = '') => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : detail));
const id = () => crypto.randomUUID();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms, what) => { for (let t = 0; t < ms; t += 500) { if (await fn()) return true; await sleep(500); } console.log('timed out waiting for', what); return false; };
const SOURCES = [
	'ui/apps/chat/src/lib/services/chat.service.ts (normalizeMessagesForApi, withLearningNotes, sendMessage)',
	'ui/apps/chat/src/lib/stores/agentic/index.svelte.ts (requestFor, runAgenticFlow, toolsFor)',
	'ui/apps/chat/src/lib/stores/chat/index.svelte.ts (the send, the compaction)',
	'ui/apps/chat/src/lib/utils/prompt-parts.ts',
	'ui/apps/chat/src/lib/utils/pins-block.ts',
	'ui/apps/chat/src/lib/utils/compaction.ts'
];

// ---- seeding through the store's own API (a chat is a root, then messages each the child of the one before)
function chain(convId, rows) {
	const msgs = [{ id: id(), convId, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: 1_760_000_000_000 }];

	rows.forEach(([role, content], i) => {
		const prev = msgs[msgs.length - 1];
		const m = { id: id(), convId, role, type: 'text', content, extra: [], parent: prev.id, children: [], timestamp: 1_760_000_060_000 + i * 60_000, ...(role === 'assistant' ? { model: 'scripted' } : {}) };

		prev.children.push(m.id);
		msgs.push(m);
	});

	return msgs;
}
async function seed(name, rows) {
	const convId = id();
	const msgs = chain(convId, rows);

	await post('/api/conversations/put', { docs: [{ id: convId, name, lastModified: Date.now(), currNode: msgs[msgs.length - 1].id }] });
	await post('/api/messages/put', { docs: msgs });

	return convId;
}
const topics = ['harbours', 'beekeeping', 'volcanoes', 'chess openings', 'bread', 'railways', 'tides', 'violins', 'glaciers', 'lighthouses', 'maps', 'moths'];
const sentence = (t, n) => `Note ${n} about ${t}: the ${t} of the old world were studied by patient people who wrote careful records, argued over small details, and passed their lessons on to students. `;
const longText = (t) => Array.from({ length: 40 }, (_, n) => sentence(t, n)).join('');

// ---- the scripted model
const state = { answers: [], completions: [], summaries: [] };
const chunk = (obj) => `data: ${JSON.stringify({ id: 'chatcmpl-scripted', object: 'chat.completion.chunk', model: 'scripted', ...obj })}\n\n`;
const sse = (delta, finish) => chunk({ choices: [{ index: 0, delta, finish_reason: null }] }) + chunk({ choices: [{ index: 0, delta: {}, finish_reason: finish }], timings: { prompt_n: 10, predicted_n: 5 } }) + 'data: [DONE]\n\n';
const answerBody = (a) => (a.calls
	? sse({ role: 'assistant', content: '', tool_calls: a.calls.map((c, i) => ({ index: i, id: `call_${i + 1}`, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) }, 'tool_calls')
	: sse({ role: 'assistant', content: a.say }, 'stop'));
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
const llamaServerVersion = () => {
	const run = spawnSync('llama-server', ['--version'], { encoding: 'utf8' });
	const lines = `${run.stdout ?? ''}\n${run.stderr ?? ''}`.split('\n').map((l) => l.trim()).filter(Boolean);

	return lines.find((l) => /version/i.test(l)) ?? lines[0] ?? 'unknown';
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
	const before = new Set((await get('/api/conversations')).map((c) => c.id));
	const box = await openChat(page, startAt);

	for (const step of steps) {
		if (step.before) await step.before();
		await box.click();
		await box.fill(step.text);
		await page.keyboard.press('Enter');
		const done = await until(async () => state.completions.length >= step.expected && (await get('/api/messages')).some((m) => m.role === 'assistant' && m.content === step.final), 120000, `${name}: the answer "${step.final}"`);

		if (!done) {
			// say what the app did instead, so a failed run explains itself
			const ids = (await get('/api/conversations')).filter((c) => !before.has(c.id) || c.id === startAt.split('/').pop()).map((c) => c.id);

			for (const m of (await get('/api/messages')).filter((x) => ids.includes(x.convId)).slice(-6)) console.log('   ', m.role, String(m.content).slice(0, 160).replace(/\n/g, ' '));
			console.log('    the page says:', (await page.locator('body').innerText()).slice(-400).replace(/\n/g, ' | '));
		}
		check(`${name}: the scripted model was called ${step.expected} time(s) in all and the answer was saved`, done && state.completions.length === step.expected, `got ${state.completions.length} calls`);
		await page.waitForTimeout(1500); // the after-reply work (notebook sync, title) lands before the next message or the removal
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
	// ALL the headers of the call, as the app sent them (normalised like the rest): a changed header is a changed request
	const requests = state.completions.map((c) => ({ headers: Object.fromEntries(Object.entries(c.headers).sort(([x], [y]) => (x < y ? -1 : 1))), body: c.body }));
	const body = normalise.value({ requests, summaries: state.summaries });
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

function firstDifference(a, b, at = '$') {
	if (JSON.stringify(a) === JSON.stringify(b)) return null;

	if (Array.isArray(a) && Array.isArray(b)) {
		for (let i = 0; i < Math.max(a.length, b.length); i++) { const f = firstDifference(a[i], b[i], `${at}[${i}]`); if (f) return f; }
	} else if (a && b && typeof a === 'object' && typeof b === 'object') {
		for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const f = firstDifference(a[k], b[k], `${at}.${k}`); if (f) return f; }
	}

	if (typeof a === 'string' && typeof b === 'string') {
		// a long text can agree for thousands of characters: say where it first differs, with the words around that place
		let i = 0;

		while (i < a.length && i < b.length && a[i] === b[i]) i++;
		const around = (t) => JSON.stringify(t.slice(Math.max(0, i - 40), i + 60));

		return `${at} (a text; first different character at ${i} of ${a.length} golden / ${b.length} now)\n  golden: ...${around(a)}\n  now:    ...${around(b)}`;
	}

	const clip = (v) => { const s = JSON.stringify(v) ?? 'undefined'; return s.length > 300 ? `${s.slice(0, 300)}... (${s.length} characters)` : s; };

	return `first difference at ${at}\n  golden: ${clip(a)}\n  now:    ${clip(b)}`;
}

// ---- the run
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
const stackRoot = path.dirname(DATA);

try {
	const page = await app.firstWindow();

	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.route('**/v1/chat/completions', async (route) => {
		const req = route.request();

		if (req.method() !== 'POST') return route.continue();
		const body = jsonOf(req);

		if (body.n_predict === 0) return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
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
	{
		const made = await scenario(page, { name: 'new-chat', startAt: '#/', answers: [{ say: 'A heat pump moves heat instead of making it.' }], steps: [{ text: 'Explain how a heat pump works.', expected: 1, final: 'A heat pump moves heat instead of making it.' }] });

		golden('new-chat', 'A new chat typed into the real message box: the default principles, the notes, the default tool list, the classic body fields', normaliser(places()));
		await remove(made);
	}

	// 2. a tool round in a chat that already has turns (its notebook is read back from the store's own copy of the chat)
	{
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
	{
		const rows = topics.map((t, i) => [i % 2 === 0 ? 'user' : 'assistant', (i % 2 === 0 ? `Tell me about ${t}. ` : '') + longText(t)]);
		const long = await seed('zz-golden-auto-compaction', rows);

		await scenario(page, { name: 'auto-compaction', startAt: `#/chat/${long}`, answers: [{ say: 'pong' }], steps: [{ text: 'Reply with only the word pong.', expected: 1, final: 'pong' }] });
		const saved = (await get('/api/messages')).filter((m) => m.convId === long && m.type === 'compaction' && m.content.trim());

		check('auto-compaction: the app compacted by itself (a compaction node with the scripted summary was saved)', saved.length === 1 && saved[0].content.includes('Summary of the earlier talk'), `${saved.length} node(s)`);
		check('auto-compaction: the summary writer was asked once', state.summaries.length === 1, `${state.summaries.length}`);
		golden('auto-compaction', 'A long chat over the auto-compact point: the real compaction (scripted summary writer), then the request that carries the framed summary, its ledger and manifest, and the kept steps', normaliser(places()));
		await remove([long]);
	}

	// 4. a chat with pins: the pins block in the system message (its fence token), then one pin added and one removed, told on the next message (a second token)
	{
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
} finally {
	await app.close();
	for (const x of [profile]) fs.rmSync(x, { recursive: true, force: true });
}
check('every request body the page sent to the model or the summary writer was JSON', badBodies.length === 0, badBodies.join(' | '));
console.log(RECORD ? 'recorded: read the diff and commit it.' : `${results.filter(Boolean).length} of ${results.length} checks passed`);
process.exit(results.every(Boolean) ? 0 : 1);
