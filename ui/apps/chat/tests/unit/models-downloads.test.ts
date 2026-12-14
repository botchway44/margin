import { describe, expect, it } from 'vitest';

import { downloadWords, parseCatalogSummary, parseDownloads, visibleDownloads } from '#lib/utils/models-downloads.ts';

const chat = (over: Record<string, unknown> = {}) => ({ active: 'chat', doneBytes: 1_200_000_000, id: 'medium', label: 'Gemma 4 12B', message: '', secondsLeft: 330, state: 'downloading', totalBytes: 7_600_000_000, use: false, bytesPerSecond: 18e6, summary: null, ...over });

describe('reading the store\'s download status', () => {
	it('reads the chat item and the summary item, with the label and whether it is from Models', () => {
		const items = parseDownloads(chat({ summary: { doneBytes: 0, id: 'summary', label: 'Summary model', message: '', secondsLeft: null, state: 'queued', totalBytes: 3_900_000_000, use: true, bytesPerSecond: 0 } }));

		expect(items.map((i) => [i.role, i.id, i.state, i.use])).toEqual([['chat', 'medium', 'downloading', false], ['summary', 'summary', 'queued', true]]);
	});

	it('reads an idle store as nothing, and a shape it does not know as nothing (never half an item)', () => {
		expect(parseDownloads({ state: 'idle', id: '', summary: null })).toEqual([]);
		expect(parseDownloads(null)).toEqual([]);
		expect(parseDownloads(chat({ state: 'exploding' }))).toEqual([]);
		expect(parseDownloads(chat({ totalBytes: 'x' }))).toEqual([]);
	});

	it('an older answer with no `use` is a first-run download', () => {
		const { use: _use, ...old } = chat();

		expect(parseDownloads(old)[0]?.use).toBe(true);
	});
});

describe('which downloads Models shows', () => {
	it('shows a running, paused or failed download from Models, and never a finished or cancelled one', () => {
		for (const state of ['queued', 'downloading', 'paused', 'checking', 'failed']) expect(visibleDownloads(parseDownloads(chat({ state })))).toHaveLength(1);

		for (const state of ['done', 'cancelled', 'skipped']) expect(visibleDownloads(parseDownloads(chat({ state })))).toHaveLength(0);
	});

	it('does not show the first-run download of the model that is already chatting', () => {
		expect(visibleDownloads(parseDownloads(chat({ use: true, state: 'downloading' })))).toHaveLength(0);
	});

	it('shows the summary model while it downloads or after it failed, whatever started it', () => {
		const summary = { doneBytes: 5, id: 'summary', label: 'Summary model', message: '', secondsLeft: null, state: 'downloading', totalBytes: 10, use: true, bytesPerSecond: 0 };

		expect(visibleDownloads(parseDownloads(chat({ state: 'idle', id: '', summary })))).toHaveLength(1);
		expect(visibleDownloads(parseDownloads(chat({ state: 'idle', id: '', summary: { ...summary, state: 'done' } })))).toHaveLength(0);
	});
});

describe('the words for a download', () => {
	const item = (over: Record<string, unknown>) => parseDownloads(chat(over))[0]!;

	it('says the progress in plain numbers', () => {
		expect(downloadWords(item({}))).toEqual({ line: '1.2 GB of 7.6 GB, about 6 minutes left', percent: 15, status: 'Downloading' });
	});

	it('says paused, checking and waiting in a word, and a failure in the store\'s own sentence', () => {
		expect(downloadWords(item({ state: 'paused' })).status).toBe('Paused');
		expect(downloadWords(item({ state: 'checking' })).status).toBe('Checking the file');
		expect(downloadWords(item({ state: 'queued' })).status).toBe('Waiting');
		expect(downloadWords(item({ message: 'You are not connected to the internet.', state: 'failed' })).line).toBe('You are not connected to the internet.');
	});
});

describe('the summary model as the catalog route gives it', () => {
	it('reads the state, the size and the words', () => {
		expect(parseCatalogSummary({ summary: { bytes: 3_862_379_648, id: 'summary', label: 'Gemma 4 E4B (summary)', state: 'available', words: '' } })).toEqual({ bytes: 3_862_379_648, id: 'summary', label: 'Gemma 4 E4B (summary)', state: 'available', words: '' });
		expect(parseCatalogSummary({ summary: null })).toBeNull();
		expect(parseCatalogSummary({ summary: { id: 'summary', state: 'weird', bytes: 1, label: 'x', words: '' } })).toBeNull();
		expect(parseCatalogSummary(null)).toBeNull();
	});
});

describe('a model that is being downloaded again cannot be deleted from its page', () => {
	const item = (over: object) => ({ role: 'chat' as const, id: 'medium', label: 'Gemma 4 12B', state: 'downloading' as const, doneBytes: 1, totalBytes: 2, secondsLeft: null, message: '', use: false, ...over });

	it('holds the model for a queued, running, paused or checking download of that id only', async () => {
		const { isBeingDownloaded } = await import('#lib/utils/models-downloads.ts');

		for (const state of ['queued', 'downloading', 'paused', 'checking'] as const) expect(isBeingDownloaded([item({ state })], 'medium')).toBe(true);
		expect(isBeingDownloaded([item({ state: 'done' })], 'medium')).toBe(false);
		expect(isBeingDownloaded([item({ state: 'failed' })], 'medium')).toBe(false);
		expect(isBeingDownloaded([item({})], 'other')).toBe(false);
		expect(isBeingDownloaded([], 'medium')).toBe(false);
	});
});
