import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({ del: vi.fn(), list: vi.fn() }));

vi.mock('#lib/services/models-installed.service.ts', () => ({ deleteInstalledModel: calls.del, getInstalledModels: calls.list }));

const { modelsInstalled } = await import('#lib/stores/models-installed.svelte.ts');
const { StoreError } = await import('#lib/services/store-error.ts');

const ONE = { active: null, installed: [], summary: null };

beforeEach(() => {
	calls.del.mockReset();
	calls.list.mockReset();
	modelsInstalled.data = null;
	modelsInstalled.loaded = false;
	modelsInstalled.loadError = '';
});

describe('the Models store', () => {
	it('holds what the store answered and says it has loaded', async () => {
		calls.list.mockResolvedValue(ONE);

		await modelsInstalled.refresh();

		expect(modelsInstalled.data).toEqual(ONE);
		expect(modelsInstalled.loaded).toBe(true);
		expect(modelsInstalled.loadError).toBe('');
	});

	it('keeps what it holds and says why when the store cannot be read', async () => {
		calls.list.mockResolvedValueOnce(ONE).mockRejectedValueOnce(new StoreError(500, 'boom'));

		await modelsInstalled.refresh();
		await modelsInstalled.refresh();

		expect(modelsInstalled.data).toEqual(ONE);
		expect(modelsInstalled.loadError).not.toBe('');
	});

	it('deletes, reloads the list and answers the bytes given back', async () => {
		calls.del.mockResolvedValue(8_100_000_000);
		calls.list.mockResolvedValue(ONE);

		const result = await modelsInstalled.remove('gemma-4-12b');

		expect(calls.del).toHaveBeenCalledWith('gemma-4-12b');
		expect(calls.list).toHaveBeenCalledTimes(1);
		expect(result).toEqual({ freedBytes: 8_100_000_000 });
		expect(modelsInstalled.deleting).toBe(false);
	});

	it("answers the store's own sentence when it refuses (the model in use) and does not reload", async () => {
		calls.del.mockRejectedValue(new StoreError(409, JSON.stringify({ error: 'This is the model Margin is using. Switch to another one first.' })));

		const result = await modelsInstalled.remove('qwen4-35b-a3b');

		expect(result).toEqual({ problem: 'This is the model Margin is using. Switch to another one first.' });
		expect(calls.list).not.toHaveBeenCalled();
		expect(modelsInstalled.deleting).toBe(false);
	});
});
