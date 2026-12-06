import { COMPACTION } from '#lib/constants/index.ts';
import { mergedEarlierNotes, notesFromMerge, requestMerge } from '#lib/services/episode-merge.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => vi.unstubAllGlobals());

function answer(body: object, status = 200) {
	return vi.fn(async () => new Response(JSON.stringify(body), { status }));
}

describe('notesFromMerge', () => {
	it('is the merged notes followed by the summaries after them', () => {
		const notes = notesFromMerge({
			consolidated: 'MERGED',
			covers: 2,
			later: ['third', 'fourth'],
			usable: true
		});

		expect(notes).toBe(['MERGED', 'third', 'fourth'].join(COMPACTION.NOTES_SEPARATOR));
	});

	it('is null unless the files can stand in for the chat notes and a merge exists', () => {
		expect(notesFromMerge({ usable: false })).toBeNull();
		expect(notesFromMerge({ consolidated: null, later: ['x'], usable: true })).toBeNull();
		expect(notesFromMerge({ consolidated: '  ', usable: true })).toBeNull();
	});
});

describe('requestMerge', () => {
	it('says the person agreed, and reports whether a merge started', async () => {
		const fetchMock = answer({ started: true }, 202);

		vi.stubGlobal('fetch', fetchMock);

		expect(await requestMerge('c1')).toBe(true);

		const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];

		expect(url).toContain('/api/episodes/consolidate');
		expect(JSON.parse(String(init.body))).toEqual({ allowExternal: true, convId: 'c1' });
	});

	it('is false, and never throws, when the store refuses or is down', async () => {
		vi.stubGlobal('fetch', answer({ error: 'no' }, 403));
		expect(await requestMerge('c1')).toBe(false);

		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
		expect(await requestMerge('c1')).toBe(false);
	});

	it('is false when a merge is already running', async () => {
		vi.stubGlobal('fetch', answer({ started: false }, 202));
		expect(await requestMerge('c1')).toBe(false);
	});
});

describe('mergedEarlierNotes', () => {
	it('asks for the episodes so far and returns the merged notes', async () => {
		const fetchMock = answer({ consolidated: 'MERGED', later: [], usable: true });

		vi.stubGlobal('fetch', fetchMock);

		expect(await mergedEarlierNotes('c 1', 3)).toBe('MERGED');
		expect(String((fetchMock.mock.calls[0] as unknown as [string])[0])).toContain('convId=c%201&expect=3');
	});

	it('is null when the store is down or answers an error', async () => {
		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
		expect(await mergedEarlierNotes('c1', 1)).toBeNull();

		vi.stubGlobal('fetch', answer({}, 500));
		expect(await mergedEarlierNotes('c1', 1)).toBeNull();
	});
});
