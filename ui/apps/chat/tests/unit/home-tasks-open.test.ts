// C-108: Home shows only open tasks, so it asks the store for those. Done tasks are never removed, so reading the whole list grows for ever.

import { afterEach, describe, expect, it, vi } from 'vitest';

import { loadHome } from '#lib/services/home.service.ts';

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('loadHome', () => {
	it('asks for the open tasks, not the whole task list', async () => {
		const asked: string[] = [];

		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) => {
				asked.push(String(url));

				return new Response('{}', { status: 404 });
			})
		);

		await loadHome();

		const tasks = asked.filter((u) => u.includes('/api/tasks'));

		expect(tasks).toHaveLength(1);
		expect(tasks[0]).toContain('/api/tasks?open=1');
	});
});
