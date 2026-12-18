// The app's tool calls are the agent core's: the request ToolsService sends to llama-server and the one executeOutputTool sends to the store, and what each
// returns or throws, are the same as before the move (services/tools.service.ts, services/output.service.ts over @margin/agent-core).
import { executeOutputTool } from '#lib/services/output.service.ts';
import { ToolsService } from '#lib/services/tools.service.ts';
import { ApiError } from '#lib/utils/index.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface Sent {
	url: string;
	method: string | undefined;
	headers: Record<string, string>;
	body: string | undefined;
}

let sent: Sent[];
let answers: (Response | Error)[];

beforeEach(() => {
	sent = [];
	answers = [];
	vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
		sent.push({
			body: typeof init?.body === 'string' ? init.body : undefined,
			headers: { ...Object.fromEntries(Object.entries(init?.headers ?? {})) },
			method: init?.method,
			url: String(url)
		});

		if (String(url).endsWith('/api/ui-token')) return new Response('{"token":"tok"}');

		const next = answers.shift();

		if (next instanceof Error) throw next;

		return next ?? new Response('{}');
	});
});

afterEach(() => vi.unstubAllGlobals());

const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status });

describe('ToolsService over the core', () => {
	it('sends POST /tools with the folder and the conversation, and reads the plain text', async () => {
		answers.push(json({ plain_text_response: 'file text' }));

		const out = await ToolsService.executeTool('read_file', { path: 'a.txt' }, undefined, '/proj', 'c1');

		expect(out).toEqual({ content: 'file text', isError: false });
		expect(sent).toHaveLength(1);
		expect(sent[0].url).toMatch(/\/tools$/);
		expect(sent[0].method).toBe('POST');
		expect(sent[0].body).toBe('{"params":{"path":"a.txt"},"tool":"read_file"}');
		expect(sent[0].headers['x-tool-cwd']).toBe('/proj');
		expect(sent[0].headers['X-Conversation-Id']).toBe('c1');
		expect(sent[0].headers['Content-Type']).toBe('application/json');
	});

	it('reads {error} as an error and anything else as its JSON text', async () => {
		answers.push(json({ error: 'no such file' }), json({ entries: [], base: '/x' }));

		expect(await ToolsService.executeTool('read_file', {})).toEqual({ content: 'no such file', isError: true });
		expect(await ToolsService.executeTool('file_glob_search', {})).toEqual({ content: '{"entries":[],"base":"/x"}', isError: false });
	});

	it('throws an ApiError with the server\'s words when the server refuses, as apiFetch always did', async () => {
		answers.push(json({ error: { message: 'tool not allowed' } }, 403));

		await expect(ToolsService.executeTool('read_file', {})).rejects.toMatchObject({ message: 'tool not allowed', name: 'ApiError', status: 403 });
		answers.push(json({ error: 'bad' }, 400));
		await expect(ToolsService.executeTool('read_file', {})).rejects.toBeInstanceOf(ApiError);
	});

	it('the raw call sends the folder and x-resp-type but no conversation, and gives the JSON back whole', async () => {
		answers.push(json({ base: '/h', entries: [1] }));

		const raw = await ToolsService.executeToolRaw('read_file', { path: 'p' }, undefined, '/h', 'base64');

		expect(raw).toEqual({ base: '/h', entries: [1] });
		expect(sent[0].headers['x-tool-cwd']).toBe('/h');
		expect(sent[0].headers['x-resp-type']).toBe('base64');
		expect(sent[0].headers['X-Conversation-Id']).toBeUndefined();
	});
});

describe('executeOutputTool over the core', () => {
	it('posts the id to the store with the page token and gives back the text', async () => {
		answers.push(json({ content: 'the rest' }));

		const out = await executeOutputTool({ id: 'o1', offset: 4 }, 'c1');

		expect(out).toEqual({ content: 'the rest', isError: false });

		const call = sent.find((s) => s.url.endsWith('/api/outputs/read'));

		expect(call?.body).toBe('{"id":"o1","offset":4}');
		expect(call?.headers['x-margin-ui']).toBe('tok');
	});

	it('answers a store error as text, and an unreachable store as "output_read error"', async () => {
		answers.push(json({ error: 'no such output' }, 404), new Error('offline'));

		expect(await executeOutputTool({ id: 'o1' }, null)).toEqual({ content: 'output_read: no such output', isError: true });
		expect((await executeOutputTool({ id: 'o1' }, null)).content).toMatch(/^output_read error: /);
	});
});
