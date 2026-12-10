import { beforeEach, describe, expect, it, vi } from 'vitest';

const lists: Array<(rows: unknown[]) => void> = [];
const rejects: Array<(why: Error) => void> = [];

vi.mock('$app/env', () => ({ browser: true }));
vi.mock('#lib/services/workspaces.service.ts', () => ({
	listProjects: vi.fn(() => new Promise<unknown[]>((resolve, reject) => { lists.push(resolve); rejects.push(reject); }))
}));

const { projectsStore } = await import('#lib/stores/projects.svelte.ts');

const row = (id: string) => ({ chats: 1, created: 1, folders: 0, id, lastModified: 1, name: id, problem: null, project: true });

describe('projectsStore.refresh', () => {
	beforeEach(() => {
		lists.length = 0;
		rejects.length = 0;
	});

	it('does not hand back a list that was read before the change: a call during a read waits for it and reads again', async () => {
		const first = projectsStore.refresh();
		const second = projectsStore.refresh(); // the change happened after the first read began
		let secondDone = false;

		void second.then(() => (secondDone = true));

		lists[0]([row('old')]);
		await first;
		await vi.waitFor(() => expect(lists).toHaveLength(2));
		expect(secondDone).toBe(false); // it must not report done on the old read
		lists[1]([row('new')]);
		await second;

		expect(projectsStore.projects.map((p) => p.id)).toEqual(['new']);
	});

	it('keeps the old list and says why when a read fails, then clears it on the next good read', async () => {
		const failed = projectsStore.refresh();

		rejects[0](new Error('The store is busy.'));
		await failed;
		expect(projectsStore.error).toBe('The store is busy.');

		const again = projectsStore.refresh();

		lists[1]([row('ok')]);
		await again;
		expect(projectsStore.error).toBeNull();
	});
});
