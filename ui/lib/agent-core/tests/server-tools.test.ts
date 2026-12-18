// The llama-server file tools and output_read, over injected ports: the request each sends and the text each answers with, worked out by hand.
import { describe, expect, it } from 'vitest';
import { listServerTools, outputReadExecutor, postServerTool, runOutputRead, runServerTool, serverToolExecutors, toolOutputOf, type HttpPorts } from '../src/index.js';

interface Sent {
	url: string;
	method: string | undefined;
	headers: Record<string, string>;
	body: string | undefined;
}

/** A fetch that records what it was asked and answers from a queue. */
function fakeHttp(answers: (Response | Error)[], extra: Partial<HttpPorts> = {}): { http: HttpPorts; sent: Sent[]; tokens: { gets: number; resets: number } } {
	const sent: Sent[] = [];
	const tokens = { gets: 0, resets: 0 };
	const http: HttpPorts = {
		fetch: async (url, init) => {
			sent.push({ body: typeof init?.body === 'string' ? init.body : undefined, headers: { ...Object.fromEntries(Object.entries(init?.headers ?? {})) }, method: init?.method, url: String(url) });

			const next = answers.shift();

			if (next instanceof Error) throw next;

			return next ?? new Response('{}');
		},
		llamaHeaders: () => ({ 'content-type': 'application/json' }),
		llamaUrl: (path) => `http://llama:8080${path}`,
		pageToken: async () => {
			tokens.gets++;

			return `token-${tokens.gets}`;
		},
		resetToken: () => {
			tokens.resets++;
		},
		storeUrl: 'http://store:8124',
		...extra
	};

	return { http, sent, tokens };
}

const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status });

describe('postServerTool', () => {
	it('sends POST /tools with the folder and the conversation as headers and {params, tool} as the body', async () => {
		const { http, sent } = fakeHttp([json({ plain_text_response: 'hi' })]);

		await postServerTool(http, { conversationId: 'c1', cwd: '/proj', params: { path: 'a.txt' }, tool: 'read_file' });

		expect(sent).toEqual([
			{
				body: '{"params":{"path":"a.txt"},"tool":"read_file"}',
				headers: { 'X-Conversation-Id': 'c1', 'content-type': 'application/json', 'x-tool-cwd': '/proj' },
				method: 'POST',
				url: 'http://llama:8080/tools'
			}
		]);
	});

	it('leaves out the folder and the conversation when there are none, and adds x-resp-type when asked', async () => {
		const { http, sent } = fakeHttp([json({}), json({})]);

		await postServerTool(http, { params: {}, tool: 'get_info' });
		await postServerTool(http, { cwd: '/p', params: {}, respType: 'base64', tool: 'read_file' });

		expect(sent[0].headers).toEqual({ 'content-type': 'application/json' });
		expect(sent[1].headers).toEqual({ 'content-type': 'application/json', 'x-resp-type': 'base64', 'x-tool-cwd': '/p' });
	});

	it('sends the API key the client puts in the headers', async () => {
		const { http, sent } = fakeHttp([json({})], { llamaHeaders: () => ({ Authorization: 'Bearer k', 'content-type': 'application/json' }) });

		await postServerTool(http, { params: {}, tool: 'get_info' });

		expect(sent[0].headers.Authorization).toBe('Bearer k');
	});
});

describe('toolOutputOf', () => {
	it('reads the three shapes of llama-server\'s answer', () => {
		expect(toolOutputOf({ plain_text_response: 'file text' })).toEqual({ content: 'file text', isError: false });
		expect(toolOutputOf({ error: 'no such file' })).toEqual({ content: 'no such file', isError: true });
		expect(toolOutputOf({ entries: [1], base: '/x' })).toEqual({ content: '{"entries":[1],"base":"/x"}', isError: false });
	});
});

describe('toolOutputOf wording', () => {
	it('the app\'s default is String(): an object error is [object Object], a list is 1,2', () => {
		expect(toolOutputOf({ error: { code: 7 } }).content).toBe('[object Object]');
		expect(toolOutputOf({ plain_text_response: [1, 2] }).content).toBe('1,2');
	});

	it('with json: true an object or a list is JSON, and strings and numbers are unchanged', () => {
		expect(toolOutputOf({ error: { code: 7 } }, { json: true })).toEqual({ content: '{"code":7}', isError: true });
		expect(toolOutputOf({ plain_text_response: [1, 2] }, { json: true })).toEqual({ content: '[1,2]', isError: false });
		expect(toolOutputOf({ error: 'x' }, { json: true }).content).toBe('x');
		expect(toolOutputOf({ plain_text_response: 5 }, { json: true }).content).toBe('5');
	});
});

describe('runServerTool', () => {
	it('gives the model JSON for an object error, never [object Object]', async () => {
		const { http } = fakeHttp([json({ error: { message: 'nope', code: 3 } })]);

		expect(await runServerTool(http, { params: {}, tool: 'read_file' })).toEqual({ content: '{"message":"nope","code":3}', isError: true });
	});

	it('gives the text of a good answer', async () => {
		const { http } = fakeHttp([json({ plain_text_response: 'abc' })]);

		expect(await runServerTool(http, { params: {}, tool: 'read_file' })).toEqual({ content: 'abc', isError: false });
	});

	it('passes a body that is not JSON on as text', async () => {
		const { http } = fakeHttp([new Response('plain words')]);

		expect(await runServerTool(http, { params: {}, tool: 'read_file' })).toEqual({ content: 'plain words', isError: false });
	});

	it('says a refused request in one line, with at most 300 characters of the server\'s words', async () => {
		const long = 'x'.repeat(400);
		const { http } = fakeHttp([new Response('boom', { status: 500 }), new Response(long, { status: 400 })]);

		expect(await runServerTool(http, { params: {}, tool: 'read_file' })).toEqual({ content: 'Error: llama-server said 500: boom', isError: true });
		expect((await runServerTool(http, { params: {}, tool: 'read_file' })).content).toBe(`Error: llama-server said 400: ${'x'.repeat(300)}`);
	});

	it('answers a lost connection as an error text, and lets a stopped call through', async () => {
		const abort = Object.assign(new Error('stopped'), { name: 'AbortError' });
		const { http } = fakeHttp([new Error('connect refused'), abort]);

		expect(await runServerTool(http, { params: {}, tool: 'read_file' })).toEqual({ content: 'Error: connect refused', isError: true });
		await expect(runServerTool(http, { params: {}, tool: 'read_file' })).rejects.toThrow('stopped');
	});
});

describe('listServerTools', () => {
	it('keeps each tool with its definition and drops anything that is not one', async () => {
		const def = { function: { name: 'read_file' }, type: 'function' };
		const { http, sent } = fakeHttp([json([{ definition: def }, { definition: { function: {} } }, 'junk'])]);

		expect(await listServerTools(http)).toEqual([{ definition: def, name: 'read_file' }]);
		expect(sent[0].url).toBe('http://llama:8080/tools');
		expect(sent[0].method).toBeUndefined();
	});

	it('throws when the server does not answer with a list', async () => {
		await expect(listServerTools(fakeHttp([json({})]).http)).rejects.toThrow('did not answer with a list');
		await expect(listServerTools(fakeHttp([new Response('', { status: 503 })]).http)).rejects.toThrow('said 503');
	});
});

describe('the llama-server executors', () => {
	it('sit in the groups the plan gives them, and need no port', () => {
		expect(serverToolExecutors(fakeHttp([]).http).map((e) => [e.name, e.group, e.needsPage || e.needsDesktop])).toEqual([
			['read_file', 'memory', false],
			['grep_search', 'memory', false],
			['file_glob_search', 'memory', false],
			['write_file', 'files-write', false],
			['edit_file', 'files-write', false],
			['get_info', 'info', false],
			['exec_shell_command', 'shell', false]
		]);
	});

	it('run the call in the chat\'s folder', async () => {
		const { http, sent } = fakeHttp([json({ plain_text_response: 'ok' })]);
		const [read] = serverToolExecutors(http);
		const out = await read.execute({ path: 'a' }, { conversationId: 'c9', folder: '/f' });

		expect(out).toEqual({ content: 'ok', isError: false });
		expect(sent[0].headers['x-tool-cwd']).toBe('/f');
		expect(sent[0].body).toBe('{"params":{"path":"a"},"tool":"read_file"}');
	});
});

describe('output_read', () => {
	it('sends the id with the page token to the store and gives back the text', async () => {
		const { http, sent } = fakeHttp([json({ content: 'the rest' })]);

		expect(await runOutputRead(http, { id: ' o1 ', offset: 5 }, 'c1')).toEqual({ content: 'the rest', isError: false });
		expect(sent).toEqual([
			{
				body: '{"id":"o1","offset":5}',
				headers: { 'content-type': 'application/json', 'x-margin-ui': 'token-1' },
				method: 'POST',
				url: 'http://store:8124/api/outputs/read'
			}
		]);
	});

	it('asks again once, with a fresh token, after a 403 (the store was restarted)', async () => {
		const { http, sent, tokens } = fakeHttp([json({ error: 'no' }, 403), json({ content: 'fine' })]);

		expect(await runOutputRead(http, { id: 'o1' }, null)).toEqual({ content: 'fine', isError: false });
		expect(tokens).toEqual({ gets: 2, resets: 1 });
		expect(sent.map((s) => s.headers['x-margin-ui'])).toEqual(['token-1', 'token-2']);
	});

	it('does not ask a third time', async () => {
		const { http, sent } = fakeHttp([json({ error: 'no' }, 403), json({ error: 'still no' }, 403)]);

		expect(await runOutputRead(http, { id: 'o1' }, null)).toEqual({ content: 'output_read: still no', isError: true });
		expect(sent).toHaveLength(2);
	});

	it('refuses a call with no id without calling the store', async () => {
		const { http, sent } = fakeHttp([]);

		expect((await runOutputRead(http, {}, null)).isError).toBe(true);
		expect(sent).toHaveLength(0);
	});

	it('says an error in the client\'s own words and writes the run log on success', async () => {
		const events: string[] = [];
		const { http } = fakeHttp([new Error('down'), json({ content: 'x' })], { describeError: (e) => `[${e.message}]`, log: (event, conv) => events.push(`${event}:${conv}`) });

		expect(await runOutputRead(http, { id: 'o1' }, 'c1')).toEqual({ content: 'output_read error: [down]', isError: true });
		await runOutputRead(http, { id: 'o1' }, 'c1');
		expect(events).toEqual(['output.tool:c1']);
	});

	it('is an executor of the memory group with the app\'s definition', () => {
		const exec = outputReadExecutor(fakeHttp([]).http);

		expect([exec.name, exec.group, exec.definition?.function.name]).toEqual(['output_read', 'memory', 'output_read']);
	});
});
