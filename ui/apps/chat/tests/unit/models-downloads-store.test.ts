import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({ downloads: vi.fn(), send: vi.fn(), summary: vi.fn(), installed: vi.fn() }));

vi.mock('#lib/services/models-downloads.service.ts', () => ({ getCatalogSummary: calls.summary, getDownloads: calls.downloads, sendDownload: calls.send }));
vi.mock('#lib/stores/models-installed.svelte.ts', () => ({ modelsInstalled: { refresh: calls.installed } }));

const { modelsDownloads } = await import('#lib/stores/models-downloads.svelte.ts');
const { StoreError } = await import('#lib/services/store-error.ts');

const item = (state: string, use = false) => ({ doneBytes: 1, id: 'medium', label: 'Gemma 4 12B', message: '', role: 'chat', secondsLeft: null, state, totalBytes: 10, use });

beforeEach(() => {
	for (const fn of Object.values(calls)) fn.mockReset();
	calls.summary.mockResolvedValue(null);
	modelsDownloads.items = [];
	modelsDownloads.problem = '';
	modelsDownloads.busy = false;
});

describe('the downloads store', () => {
	it('holds what the store says and shows a download from Models', async () => {
		calls.downloads.mockResolvedValue([item('downloading')]);

		await modelsDownloads.refresh();

		expect(modelsDownloads.visible.map((i) => i.id)).toEqual(['medium']);
	});

	it('reloads the models list the moment a download that was running is finished', async () => {
		calls.downloads.mockResolvedValueOnce([item('downloading')]).mockResolvedValueOnce([item('done')]);

		await modelsDownloads.refresh();
		expect(calls.installed).not.toHaveBeenCalled();
		await modelsDownloads.refresh();

		expect(calls.installed).toHaveBeenCalledTimes(1);
		expect(modelsDownloads.visible).toEqual([]);
	});

	it('keeps what it shows when the store does not answer once', async () => {
		calls.downloads.mockResolvedValueOnce([item('paused')]).mockRejectedValueOnce(new StoreError(500, 'x'));

		await modelsDownloads.refresh();
		await modelsDownloads.refresh();

		expect(modelsDownloads.visible).toHaveLength(1);
	});

	it('sends each click to the store with the role, cancel deletes the part, retry asks again without naming the model in use', async () => {
		calls.downloads.mockResolvedValue([item('failed')]);
		calls.send.mockResolvedValue(undefined);

		await modelsDownloads.pause('chat');
		await modelsDownloads.resume('chat');
		await modelsDownloads.cancel('chat');
		await modelsDownloads.retry(item('failed') as never);
		await modelsDownloads.getSummary('summary');

		expect(calls.send.mock.calls.map((c) => [c[0], c[1]])).toEqual([
			['pause', { role: 'chat' }],
			['resume', { role: 'chat' }],
			['cancel', { deleteFile: true, role: 'chat' }],
			['start', { id: 'medium', use: false }],
			['start-summary', { id: 'summary' }]
		]);
	});

	it('shows the store\'s own sentence when a click is refused, and clears it on the next click', async () => {
		calls.downloads.mockResolvedValue([]);
		calls.send.mockRejectedValueOnce(new StoreError(409, 'A download is already in progress. Pause or cancel it first.', 'said', 'A download is already in progress. Pause or cancel it first.')).mockResolvedValueOnce(undefined);

		expect(await modelsDownloads.pause('chat')).toBe(false);
		expect(modelsDownloads.problem).toBe('A download is already in progress. Pause or cancel it first.');
		expect(await modelsDownloads.pause('chat')).toBe(true);
		expect(modelsDownloads.problem).toBe('');
		expect(modelsDownloads.busy).toBe(false);
	});
});
