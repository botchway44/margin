import { BROWSER_TOOLS } from '#lib/utils/browser-tool.ts';
import { buildBrowserToolDefinitions } from '#lib/utils/browser-tool-definitions.ts';
import { formatBrowserReply, parseTab, tabName, toRequest, UNTRUSTED_NOTE } from '#lib/utils/browser-tool.ts';
import { describe, expect, it } from 'vitest';

describe('browser tabs', () => {
	it('names tabs by where they live and parses them back', () => {
		expect(tabName('background', 3)).toBe('bg-3');
		expect(tabName('app', 1)).toBe('app-1');
		expect(parseTab('bg-3')).toEqual({ id: 3, where: 'background' });
		expect(parseTab('app-12')).toEqual({ id: 12, where: 'app' });
		expect(parseTab('3')).toBeNull();
		expect(parseTab('web-1')).toBeNull();
		expect(parseTab(undefined)).toBeNull();
	});
});

describe('toRequest', () => {
	it('opens in the background browser unless the app browser is asked for, and adds https', () => {
		expect(toRequest('browser_open', { url: 'example.com' })).toEqual({ request: { action: 'open', url: 'https://example.com' }, where: 'background' });
		expect(toRequest('browser_open', { url: 'http://a.test/x', where: 'app' })).toEqual({ request: { action: 'open', url: 'http://a.test/x' }, where: 'app' });
		expect(toRequest('browser_open', { url: '  ' })).toHaveProperty('error');
	});

	it('sends a tool to the browser its tab lives in, and refuses a missing or malformed tab', () => {
		expect(toRequest('browser_click', { ref: 4, tab: 'app-2' })).toEqual({ request: { action: 'click', ref: 4, tab: 2 }, where: 'app' });
		expect(toRequest('browser_type', { ref: 1, submit: true, tab: 'bg-1', text: 'hi' })).toEqual({
			request: { action: 'type', ref: 1, submit: true, text: 'hi', tab: 1 },
			where: 'background'
		});
		expect(toRequest('browser_click', { ref: 4 })).toHaveProperty('error');
		expect(toRequest('browser_snapshot', { tab: 'nonsense' })).toHaveProperty('error');
	});
});

describe('formatBrowserReply', () => {
	it('marks a snapshot as a stranger\'s text and lists the numbered elements', () => {
		const text = formatBrowserReply(
			'browser_snapshot',
			{ items: ['[1] link "Home" -> https://a.test/'], text: 'Welcome', title: 'A', url: 'https://a.test/' },
			'background'
		);

		expect(text.startsWith(UNTRUSTED_NOTE)).toBe(true);
		expect(text).toContain('[1] link "Home"');
		expect(text).toContain('Welcome');
	});

	it('puts a screenshot on a line of its own so the chat turns it into an image', () => {
		const text = formatBrowserReply('browser_screenshot', { png: 'AAAA' }, 'app');

		expect(text.split('\n').some((line) => line === 'data:image/png;base64,AAAA')).toBe(true);
	});

	it('names the opened tab with its browser prefix and mentions an error status from the site', () => {
		expect(formatBrowserReply('browser_open', { status: 200, tab: 2, title: 'T', url: 'https://a.test/' }, 'background')).toContain('bg-2');
		expect(formatBrowserReply('browser_open', { status: 403, tab: 1, url: 'https://a.test/' }, 'app')).toContain('HTTP 403');
	});
});

describe('browser tool definitions', () => {
	it('defines every tool name once', () => {
		const names = buildBrowserToolDefinitions().map((d) => d.function.name);

		expect([...names].sort()).toEqual([...BROWSER_TOOLS].sort());
	});
});
