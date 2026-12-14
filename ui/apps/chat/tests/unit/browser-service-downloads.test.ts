import { executeBrowserTool } from '#lib/services/browser.service.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

const saved = { abs: '/d/chats/c1/work/downloads/report.csv', host: 'docs.example.com', name: 'report.csv', notOpened: false, ok: true, path: 'work/downloads/report.csv', size: 8, type: 'csv' };

/** C-359: the page sends the chat with every app-browser call, and shows what was downloaded in the result. */
describe('the browser tool and downloads', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('tells the app browser which chat is asking, and that it wants the download notes', async () => {
		const run = vi.fn(async (_action: string, _args?: Record<string, unknown>) => ({ ok: true }));

		vi.stubGlobal('window', { desktop: { browser: { run } } });
		await executeBrowserTool('browser_click', { ref: 3, tab: 'app-2' }, 'chat-7', new AbortController().signal);
		expect(run).toHaveBeenCalledWith('click', expect.objectContaining({ chat: 'chat-7', ref: 3, report: true, tab: 2 }));
	});

	it('puts a downloaded file in the result, one line, after the page answer', async () => {
		vi.stubGlobal('window', { desktop: { browser: { run: vi.fn(async () => ({ downloads: [saved], ok: true, title: 'Export', url: 'https://docs.example.com/' })) } } });
		const result = await executeBrowserTool('browser_click', { ref: 3, tab: 'app-2' }, 'chat-7', new AbortController().signal);

		expect(result.isError).toBe(false);
		expect(result.content).toContain('Downloaded: "work/downloads/report.csv" (8 bytes, csv, from docs.example.com). Read it with read_file, path "/d/chats/c1/work/downloads/report.csv".');
	});

	it('still tells what was downloaded when the click itself failed', async () => {
		vi.stubGlobal('window', { desktop: { browser: { run: vi.fn(async () => ({ downloads: [{ host: 'docs.example.com', ok: false, refused: 'not saved: over 100 MB' }], error: 'the page moved', ok: false })) } } });
		const result = await executeBrowserTool('browser_click', { ref: 3, tab: 'app-2' }, 'chat-7', new AbortController().signal);

		expect(result.isError).toBe(true);
		expect(result.content).toContain('Browser error: the page moved');
		expect(result.content).toContain('Not saved: over 100 MB (from docs.example.com).');
	});

	it('never sends a chat to the hidden browser, and a call with no chat sends none', async () => {
		const run = vi.fn(async (_action: string, _args?: Record<string, unknown>) => ({ ok: true }));
		const fetched = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));

		vi.stubGlobal('window', { desktop: { browser: { run } } });
		vi.stubGlobal('fetch', fetched);
		await executeBrowserTool('browser_click', { ref: 3, tab: 'bg-1' }, 'chat-7', new AbortController().signal);
		expect(JSON.parse(String((fetched.mock.calls[0] as unknown as [string, RequestInit])[1].body))).not.toHaveProperty('chat');
		await executeBrowserTool('browser_click', { ref: 3, tab: 'app-1' }, null, new AbortController().signal);
		expect(run.mock.calls.at(-1)?.[1]).not.toHaveProperty('chat');
	});
});
