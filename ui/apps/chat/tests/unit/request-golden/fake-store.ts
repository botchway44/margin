// A fake chat store plus a fake model server for the request goldens (C-436 S0). It answers the few endpoints a request is built from
// (notes, defaults, pins, settings, tool list, the notebook) and records every call to the model's /v1/chat/completions, headers and body.
// Nothing here changes what the app sends: it only supplies the inputs the real code reads.
import { asObject, asString, asStrings, type Json, parseJson } from './json';
import type { DatabaseMessage } from '#lib/types/database.js';

export interface FakePin {
	id: string;
	text: string;
	kind: 'hand' | 'auto';
}

export interface FakeMemory {
	text: string;
	folderText?: string;
	episodesDir?: string | null;
}

/** A stored chat the store can read back (search_chats and the other table reads go through these rows). */
export interface FakeChat {
	id: string;
	messages: DatabaseMessage[];
	name: string;
	workspaceId: string;
}

export interface RecordedCall {
	body: string;
	headers: Record<string, string>;
}

/** One scripted model answer: plain words, or tool calls (name and JSON arguments). */
export type ModelAnswer = { say: string } | { calls: { arguments: string; name: string }[] };

export interface FakeStoreSetup {
	/** the built-in default principles (GET /api/defaults) */
	principles: string;
	/** GET /api/memory?conv= for each chat; a chat not listed gets `me` */
	memory: Record<string, FakeMemory>;
	me: FakeMemory;
	/** the pins each chat has now; a test may change this between two requests */
	pins: Record<string, FakePin[]>;
	/** the tools llama-server lists on GET /tools */
	serverTools: { description: string; name: string; parameters: object }[];
	/** the notebook's answers by `what` (GET /api/notebook?what=...) */
	notebook: Record<string, object>;
	/** what a server tool answers (POST /tools), by tool name */
	serverToolResults: Record<string, string>;
	/** the chats the store holds besides the one being sent in (a read of a table or a word search answers from these) */
	chats: FakeChat[];
	/** GET /api/connectors */
	connectors: object[];
	/** GET /api/google/accounts: the signed-in accounts (the Google tools are offered only with one) */
	googleAccounts: object[];
	/** what GET /api/search/messages answers: the hits of the word search */
	searchHits: { convId: string; id: string; kind: 'chat' | 'message'; score: number }[];
	/** what POST /api/summarize answers (the summary model's text) */
	summary: string;
	/** what the model answers to the 1st, 2nd, ... call */
	answers: ModelAnswer[];
}

export interface FakeStore {
	completions: RecordedCall[];
	setup: FakeStoreSetup;
	/** every body sent to POST /api/summarize, in order (what the summary model is asked) */
	summaries: Json[];
	/** every pre-encode request (n_predict 0) sent to the model, in order */
	preEncodes: RecordedCall[];
	/** every word search asked of the store (GET /api/search/messages), as its query pairs */
	searches: string[][][];
	/** every URL asked that nothing here answers (a golden test fails when this is not empty) */
	unanswered: string[];
}

function conversationRow(chat: FakeChat | undefined): object | null {
	if (!chat) return null;

	return {
		currNode: chat.messages[chat.messages.length - 1]?.id ?? null,
		id: chat.id,
		lastModified: chat.messages[chat.messages.length - 1]?.timestamp ?? 0,
		name: chat.name,
		workspaceId: chat.workspaceId
	};
}

const json = (body: object, status = 200): Response =>
	new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' }, status });

function pinView(pins: FakePin[]): object {
	return {
		counts: {
			active: pins.length,
			auto: 0,
			autoCharsMax: 3000,
			autoMax: 15,
			chars: 0,
			charsMax: 6000,
			max: 30,
			older: 0
		},
		migrated: null,
		older: [],
		pins: pins.map((p, i) => ({
			edited: false,
			from: 'you',
			id: p.id,
			key: null,
			kind: p.kind,
			label: null,
			legacy: false,
			origin: p.kind,
			quote: null,
			ref: null,
			status: 'active',
			supersededBy: null,
			supersedes: null,
			t: i + 1,
			text: p.text,
			tool: null
		}))
	};
}

function memoryBody(memory: FakeMemory): object {
	return {
		aliases: [],
		allowed: [],
		chatDir: null,
		dataDir: '/data',
		episodesDir: memory.episodesDir ?? null,
		folderText: memory.folderText ?? '',
		memoryDir: '/data/me',
		parts: [],
		project: false,
		text: memory.text
	};
}

function sse(answer: ModelAnswer): string {
	const chunk = (delta: object, finish: string | null): string =>
		`data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish, index: 0 }], id: 'chatcmpl-scripted', model: 'scripted', object: 'chat.completion.chunk' })}\n\n`;

	if ('say' in answer)
		return (
			chunk({ content: answer.say, role: 'assistant' }, null) +
			chunk({}, 'stop') +
			'data: [DONE]\n\n'
		);

	const calls = answer.calls.map((c, index) => ({
		function: { arguments: c.arguments, name: c.name },
		id: `call_${index}`,
		index,
		type: 'function'
	}));

	return (
		chunk({ content: '', role: 'assistant', tool_calls: calls }, null) +
		chunk({}, 'tool_calls') +
		'data: [DONE]\n\n'
	);
}

/** Replaces the global fetch with the fake store; `restore()` puts the old one back. */
export function installFakeStore(setup: FakeStoreSetup): { restore: () => void; store: FakeStore } {
	const store: FakeStore = {
		completions: [],
		preEncodes: [],
		searches: [],
		setup,
		summaries: [],
		unanswered: []
	};
	const original = globalThis.fetch;
	const prefs = new Map<string, string>();

	globalThis.fetch = async (
		input: RequestInfo | URL,
		init: RequestInit = {}
	): Promise<Response> => {
		const url = new URL(
			typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
			'http://127.0.0.1:8124/'
		);
		const method = init.method ?? 'GET';
		const body = typeof init.body === 'string' ? init.body : '';

		if (url.pathname.endsWith('/v1/chat/completions')) {
			const headers: Record<string, string> = {};

			new Headers(init.headers).forEach((value, name) => (headers[name] = value));

			if (asObject(parseJson(body))?.n_predict === 0) {
				store.preEncodes.push({ body, headers });

				return json({ timings: { cache_n: 0, prompt_n: 10 } });
			}

			store.completions.push({ body, headers });

			const answer = setup.answers[store.completions.length - 1] ?? { say: 'ok' };

			return new Response(sse(answer), {
				headers: { 'content-type': 'text/event-stream' },
				status: 200
			});
		}

		if (url.pathname === '/api/prefs') {
			if (method === 'GET') return json({ items: Object.fromEntries(prefs) });

			const write = asObject(parseJson(body));
			const key = asString(write?.key);
			const value = asString(write?.value);

			if (key !== null && value !== null) prefs.set(key, value);
			else if (key !== null) prefs.delete(key);

			return json({ ok: true });
		}

		if (url.pathname === '/api/defaults') return json({ principles: setup.principles });

		if (url.pathname === '/api/memory')
			return json(memoryBody(setup.memory[url.searchParams.get('conv') ?? ''] ?? setup.me));

		if (url.pathname === '/api/pins' && method === 'GET')
			return json(pinView(setup.pins[url.searchParams.get('conv') ?? ''] ?? []));

		if (url.pathname === '/tools' && method === 'GET') {
			return json(
				setup.serverTools.map((t) => ({
					definition: {
						function: { description: t.description, name: t.name, parameters: t.parameters },
						type: 'function'
					},
					display_name: t.name,
					permissions: { write: false },
					tool: t.name,
					type: 'server',
					uses_cwd: false
				}))
			);
		}

		if (url.pathname === '/api/notebook' && method === 'GET')
			return json(setup.notebook[url.searchParams.get('what') ?? ''] ?? {});

		if (url.pathname === '/tools' && method === 'POST') {
			const tool = asString(asObject(parseJson(body))?.tool) ?? '';

			return json({ plain_text_response: setup.serverToolResults[tool] ?? '' });
		}

		// the answers of a chat with nothing special: no whiteboard, no rows to read back, the log and the wait report accepted, no folder of its own
		if (/^\/api\/chats\/[^/]+\/board$/.test(url.pathname)) return json({ exists: false });

		if (url.pathname === '/api/log' || url.pathname === '/api/model/waits')
			return json({ ok: true });

		if (url.pathname === '/api/conversations/get') {
			const ids = asStrings(asObject(parseJson(body))?.ids);

			return json(ids.map((id) => conversationRow(setup.chats.find((c) => c.id === id))));
		}

		if (url.pathname === '/api/conversations' && method === 'GET')
			return json(setup.chats.map(conversationRow));

		if (url.pathname === '/api/messages/query') {
			const value = asObject(parseJson(body))?.value;
			const wanted = typeof value === 'string' ? [value] : asStrings(value);

			return json(setup.chats.filter((c) => wanted.includes(c.id)).flatMap((c) => c.messages));
		}

		if (url.pathname === '/api/search/messages') {
			store.searches.push([...url.searchParams.entries()]);

			return json({ hasMore: false, items: setup.searchHits, nextCursor: null });
		}

		if (url.pathname === '/api/google/accounts') return json({ accounts: setup.googleAccounts });

		if (url.pathname === '/api/connectors') return json({ connectors: setup.connectors });

		if (url.pathname === '/api/chatfolder')
			return json({ error: 'no folder of its own in the fake store' }, 404);

		// the folder guard: this fake store judges every file call "allow" (the real one follows links; the guard's own tests cover that). Without an answer the page
		// refuses a file tool (C-444), so a scenario that reads a file needs one.
		if (url.pathname === '/api/folderguard/check')
			return json({
				blocked: [],
				canRemember: false,
				folder: '/fake-work',
				folderStatus: 'ok',
				paths: [],
				verdict: 'allow'
			});

		// the summary model, for the mid-run compaction a long run starts: one fixed summary
		if (url.pathname === '/api/summarizer')
			return json({
				allowExternal: false,
				model: 'summary-fixture',
				provider: 'local',
				providers: []
			});

		if (url.pathname === '/api/summarize') {
			store.summaries.push(parseJson(body));

			return json({ model: 'summary-fixture', summary: setup.summary });
		}

		store.unanswered.push(`${method} ${url.pathname}`);

		return json({ error: 'not answered by the fake store' }, 404);
	};

	return {
		restore: () => {
			globalThis.fetch = original;
		},
		store
	};
}
