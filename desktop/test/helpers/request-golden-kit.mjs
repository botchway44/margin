// Parts of desktop/test/request-golden.mjs: the sources named in a golden's header, seeding chats through the store's API, the scripted model's answers,
// the llama-server version, the first-difference report, and the headers a golden pins.
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

export const SOURCES = [
	'ui/apps/chat/src/lib/services/chat.service.ts (normalizeMessagesForApi, withLearningNotes, sendMessage)',
	'ui/apps/chat/src/lib/stores/agentic/index.svelte.ts (requestFor, runAgenticFlow, toolsFor)',
	'ui/apps/chat/src/lib/stores/chat/index.svelte.ts (the send, the compaction)',
	'ui/apps/chat/src/lib/utils/prompt-parts.ts',
	'ui/apps/chat/src/lib/utils/pins-block.ts',
	'ui/apps/chat/src/lib/utils/compaction.ts'
];

const id = () => crypto.randomUUID();

// seeding through the store's own API (a chat is a root, then messages each the child of the one before)
function chain(convId, rows) {
	const msgs = [{ id: id(), convId, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: 1_760_000_000_000 }];

	rows.forEach(([role, content, more], i) => {
		const prev = msgs[msgs.length - 1];
		const m = { id: id(), convId, role, type: 'text', content, extra: [], parent: prev.id, children: [], timestamp: 1_760_000_060_000 + i * 60_000, ...(role === 'assistant' ? { model: 'scripted' } : {}), ...(more ?? {}) };

		prev.children.push(m.id);
		msgs.push(m);
	});

	return msgs;
}
export const seeder = (post) => async function seed(name, rows) {
	const convId = id();
	const msgs = chain(convId, rows);

	await post('/api/conversations/put', { docs: [{ id: convId, name, lastModified: Date.now(), currNode: msgs[msgs.length - 1].id }] });
	await post('/api/messages/put', { docs: msgs });

	return convId;
}

export const topics = ['harbours', 'beekeeping', 'volcanoes', 'chess openings', 'bread', 'railways', 'tides', 'violins', 'glaciers', 'lighthouses', 'maps', 'moths'];
const sentence = (t, n) => `Note ${n} about ${t}: the ${t} of the old world were studied by patient people who wrote careful records, argued over small details, and passed their lessons on to students. `;
export const longText = (t) => Array.from({ length: 40 }, (_, n) => sentence(t, n)).join('');

// The chunks carry NO completion id and NO model name, on purpose. Real llama-server sends both, and the page then saves each with a not-awaited update of the
// message row (stores/chat recordModel and recordCompletionId). `Table.update` (services/remote-db.ts) reads the whole row, changes it and writes the whole row
// back, so under load a slow earlier write can land AFTER the final {content} write and put the old row (content '') back: the reply is shown but never saved,
// and the notebook, the pre-encode and the next request lose it. That is an app bug, logged on its own (see the S0c report); the request bodies do not depend
// on either value, so leaving them out makes the recording the same on every machine without hiding the bug in a wait.
const chunk = (obj) => `data: ${JSON.stringify({ object: 'chat.completion.chunk', ...obj })}\n\n`;
const sse = (delta, finish) => chunk({ choices: [{ index: 0, delta, finish_reason: null }] }) + chunk({ choices: [{ index: 0, delta: {}, finish_reason: finish }], timings: { prompt_n: 10, predicted_n: 5 } }) + 'data: [DONE]\n\n';
export const answerBody = (a) => (a.calls
	? sse({ role: 'assistant', content: '', tool_calls: a.calls.map((c, i) => ({ index: i, id: `call_${i + 1}`, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) }, 'tool_calls')
	: sse({ role: 'assistant', content: a.say }, 'stop'));

/** The first line of `llama-server --version` that says the version: the server tools and the text of read_file come from it. */
export const llamaServerVersion = () => {
	const run = spawnSync('llama-server', ['--version'], { encoding: 'utf8' });
	const lines = `${run.stdout ?? ''}\n${run.stderr ?? ''}`.split('\n').map((l) => l.trim()).filter(Boolean);

	return lines.find((l) => /version/i.test(l)) ?? lines[0] ?? 'unknown';
};

export function firstDifference(a, b, at = '$') {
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

/**
 * What the app itself sets on a call to the model, and nothing the browser adds: the content type, the conversation id (when it sets one), whether an
 * authorization header is there (never its value), the user agent as <UA> (it names the app and Electron versions), and where the call came from.
 */
export function pinnedHeaders(h) {
	const out = { 'content-type': h['content-type'] };

	for (const name of ['x-conversation-id', 'origin', 'referer']) if (h[name] !== undefined) out[name] = h[name];

	out.authorization = h.authorization ? '<present>' : '<absent>';
	out['user-agent'] = '<UA>';

	return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
}
