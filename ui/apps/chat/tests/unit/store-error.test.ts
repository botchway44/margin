// ONE friendly-error path for everything the chat store can say. Per service: fake store replies, never a bare key name.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const toast = vi.hoisted(() => ({ custom: vi.fn(() => 1), dismiss: vi.fn(), error: vi.fn(), info: vi.fn(), loading: vi.fn() }));

vi.mock('svelte-sonner', () => ({ toast }));

import { listConnectors } from '#lib/services/connectors.service.ts';
import { findFolders } from '#lib/services/folder-transfer.ts';
import { getSandboxStatus } from '#lib/services/sandbox-admin.ts';
import { describeError, friendlyStoreMessage, OFFLINE_TEXT, reportStoreError, REQUEST_TEXT,SERVER_TEXT, StoreError } from '#lib/services/store-error.ts';
import { NEWER_SERVICE_TEXT, resetStoreStaleForTests } from '#lib/services/store-stale.ts';
import { chooseSummarizer,getSummarizer } from '#lib/services/summarizer.ts';
import { summarizeViaStore } from '#lib/services/summary.ts';
import { listUpdates } from '#lib/services/updates.service.ts';

type Reply = { status: number; body: string } | 'offline';

function fakeStore(reply: Reply): void {
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => {
			if (reply === 'offline') throw new TypeError('Failed to fetch');

			return new Response(reply.body, { headers: { 'content-type': 'application/json' }, status: reply.status });
		})
	);
}

const RAW = /bad request|unknown action|\bid\b'|{"error"|stack|traceback|chat store said \d|^\d{3}$/i;
const services: [string, () => Promise<unknown>][] = [
	['summary', () => summarizeViaStore([], 'p')],
	['summarizer load', () => getSummarizer()],
	['summarizer save', () => chooseSummarizer('x', 'm', false)],
	['folder transfer', () => findFolders('docs')],
	['sandbox status', () => getSandboxStatus()],
	['connectors', () => listConnectors()],
	['updates', () => listUpdates()]
];

describe('every store service speaks plainly', () => {
	beforeEach(() => {
		resetStoreStaleForTests();
		toast.error.mockClear();
		delete (globalThis as { window?: unknown }).window;
	});
	afterEach(() => vi.unstubAllGlobals());

	for (const [name, call] of services) {
		it(`${name}: an unknown route becomes the newer-service sentence`, async () => {
			fakeStore({ body: '{"error":"unknown action: roundrun"}', status: 404 });
			await expect(call()).rejects.toThrow(NEWER_SERVICE_TEXT);
		});
		it(`${name}: a bare key name never reaches the person`, async () => {
			fakeStore({ body: '{"error":"bad request: \'id\'"}', status: 400 });
			const error = await call().then(() => null, (e: unknown) => e);

			expect(error).toBeInstanceOf(Error);
			expect(describeError(error)).toBe(REQUEST_TEXT);
			expect(describeError(error)).not.toMatch(RAW);
			expect(error).toBeInstanceOf(StoreError);
			expect((error as StoreError).details).toMatch(/bad request/);
		});
		it(`${name}: the store being down says it can't be reached`, async () => {
			fakeStore('offline');
			const error = await call().then(() => null, (e: unknown) => e);

			expect(describeError(error)).toBe(OFFLINE_TEXT);
		});
		it(`${name}: a server failure is one plain sentence, the raw text is only in details`, async () => {
			fakeStore({ body: '{"error":"Traceback (most recent call last): KeyError"}', status: 500 });
			const error = await call().then(() => null, (e: unknown) => e);

			expect(describeError(error)).toBe(SERVER_TEXT);
			expect((error as StoreError).details).toMatch(/Traceback/);
		});
	}

	it('a human sentence from the store is kept', () => {
		expect(friendlyStoreMessage(409, 'The folder already exists.').message).toBe('The folder already exists.');
		expect(friendlyStoreMessage(400, '').message).toBe(REQUEST_TEXT);
	});

	it('reportStoreError: failure toast with Copy details, and Retry when the store is down', () => {
		const writeText = vi.fn(async () => {});

		(globalThis as { window?: unknown }).window = {};
		vi.stubGlobal('navigator', { clipboard: { writeText } });
		const retry = vi.fn();

		reportStoreError(new StoreError(500, 'Traceback X'), retry);
		let [message, options] = toast.error.mock.calls[0];

		expect(message).toBe(SERVER_TEXT);
		expect(options.action.label).toBe('Copy details');
		options.action.onClick();
		expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Traceback X'));
		toast.error.mockClear();
		reportStoreError(new StoreError(0, 'Failed to fetch', 'offline'), retry);
		[message, options] = toast.error.mock.calls[0];
		expect(message).toBe(OFFLINE_TEXT);
		expect(options.action.label).toBe('Retry');
		options.action.onClick();
		expect(retry).toHaveBeenCalled();
	});
});
