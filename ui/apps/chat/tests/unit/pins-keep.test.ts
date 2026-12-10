import { keepPin } from '#lib/services/pins.service.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls: { body: string; method: string; url: string; token: string | null }[] = [];

function answer(status: number, body: object): Response {
	return new Response(JSON.stringify(body), {
		headers: { 'content-type': 'application/json' },
		status
	});
}

describe('Keep for this project / Keep for all chats', () => {
	beforeEach(() => {
		calls.length = 0;
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string, init?: RequestInit) => {
				const headers = new Headers(init?.headers);

				if (String(url).endsWith('/api/ui-token')) return answer(200, { token: 'tok' });

				calls.push({
					body: String(init?.body ?? ''),
					method: init?.method ?? 'GET',
					token: headers.get('x-margin-ui'),
					url: String(url)
				});

				return answer(200, { outcome: calls.length > 1 ? 'already' : 'kept' });
			})
		);
	});

	afterEach(() => vi.unstubAllGlobals());

	it('sends one POST with the page token naming the chat, the pin and the place; a second press is told it was already there', async () => {
		expect(await keepPin('c1', 'p3', 'project')).toBe('kept');
		expect(await keepPin('c1', 'p3', 'project')).toBe('already');

		expect(calls[0]).toMatchObject({ method: 'POST', token: 'tok' });
		expect(calls[0].url).toMatch(/\/api\/pins\/keep$/);
		expect(JSON.parse(calls[0].body)).toEqual({ conv: 'c1', id: 'p3', to: 'project' });
	});

	it('says the store words when it refuses (a chat that is not in a project)', async () => {
		vi.mocked(fetch).mockImplementation(async (url) =>
			String(url).endsWith('/api/ui-token')
				? answer(200, { token: 'tok' })
				: answer(400, { error: 'This chat is not in a project. Make it a project first.' })
		);

		await expect(keepPin('c1', 'p3', 'project')).rejects.toThrow(/not in a project/);
	});
});
