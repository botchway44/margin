import { afterEach, describe, expect, it, vi } from 'vitest';
import { deny } from '../../src/lib/components/app/scheduled/ScheduledJobActions.ts';
import type { JobRow } from '#lib/utils/schedule-tool.ts';

const job = { id: 'j-1', name: 'Morning inbox' } as JobRow;

afterEach(() => vi.unstubAllGlobals());

describe('denying a proposed job', () => {
	it('removes it through the delete route', async () => {
		const fetchMock = vi.fn(async () => new Response('{"ok":true}', { status: 200 }));

		vi.stubGlobal('fetch', fetchMock);

		const result = await deny(job);
		const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];

		expect(url).toMatch(/\/api\/schedule\/delete$/);
		expect(JSON.parse(String(init.body))).toEqual({ id: 'j-1' });
		expect(result).toMatchObject({ isError: false, message: 'Denied "Morning inbox".' });
	});

	it('reports a failure and does not claim it was denied', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"no such job"}', { status: 404 })));

		expect(await deny(job)).toMatchObject({ isError: true, message: 'no such job' });
	});
});
