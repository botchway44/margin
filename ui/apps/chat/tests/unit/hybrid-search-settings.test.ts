/** Settings, Memory (C-445 S5): the switch is a registry field that autosaves, writes the store's own pref "1" or "0" (default off), and the status line says what the store says. */
import {
	SETTING_CONFIG_DEFAULT,
	SETTINGS_CHAT_SECTIONS,
	SETTINGS_KEYS,
	SETTINGS_SECTION_SLUGS
} from '#lib/constants/index.ts';
import { SettingsFieldType } from '#lib/enums/index.ts';
import { appStorage } from '#lib/services/app-storage.ts';
import { HYBRID_SEARCH_PREF_KEY, SettingsService } from '#lib/services/settings.service.ts';
import { createSettingsAutosave } from '#lib/stores/settings-autosave.svelte.ts';
import {
	hybridStatusLine,
	modelNeedsDownload,
	parseHybridStatus
} from '#lib/utils/hybrid-search.ts';
import type { DownloadItem } from '#lib/utils/models-downloads.ts';
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('$app/env', () => ({ browser: true }));

beforeAll(() => {
	const kept = new Map<string, string>();
	const polyfill: Storage = {
		clear: () => kept.clear(),
		getItem: (k) => (kept.has(k) ? (kept.get(k) ?? null) : null),
		key: (i) => Array.from(kept.keys())[i] ?? null,
		get length() {
			return kept.size;
		},
		removeItem: (k) => {
			kept.delete(k);
		},
		setItem: (k, v) => {
			kept.set(k, String(v));
		}
	};

	Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: polyfill });
});

const FIELD = SETTINGS_CHAT_SECTIONS.find(
	(s) => s.slug === SETTINGS_SECTION_SLUGS.MEMORY
)?.fields?.find((f) => f.key === SETTINGS_KEYS.HYBRID_SEARCH);
const RAW = {
	embedded_messages: 4000,
	embedded_pages: 120,
	mode: 'on',
	model: 'ready',
	model_file: 'present',
	queued_messages: 5000,
	queued_pages: 680,
	reason: '',
	waiting: null
};

describe('the "Search by meaning too" switch', () => {
	it('is a checkbox in the Search section, off by default, with its words', () => {
		expect(FIELD?.type).toBe(SettingsFieldType.CHECKBOX);
		expect(FIELD?.label).toBe('Search by meaning too (small local model, CPU)');
		expect(SETTING_CONFIG_DEFAULT[SETTINGS_KEYS.HYBRID_SEARCH]).toBe(false);
	});

	it('autosaves at once, and the store pref is "1" only for a saved true', async () => {
		const saved: Record<string, string | number | boolean>[] = [];
		const autosave = createSettingsAutosave({
			apply: (updates) => saved.push(updates),
			fields: FIELD ? [FIELD] : [],
			labelOf: (key) => key,
			retry: vi.fn(),
			settle: async () => null
		});

		await autosave.change(SETTINGS_KEYS.HYBRID_SEARCH, true);
		expect(saved).toEqual([{ hybridSearch: true }]);
		expect(autosave.status).toBe('saved');

		SettingsService.saveConfig({ hybridSearch: true }, []);
		expect(appStorage.getItem(HYBRID_SEARCH_PREF_KEY)).toBe('1');
		SettingsService.saveConfig({ hybridSearch: false }, []);
		expect(appStorage.getItem(HYBRID_SEARCH_PREF_KEY)).toBe('0');
		SettingsService.saveConfig({}, []);
		expect(appStorage.getItem(HYBRID_SEARCH_PREF_KEY)).toBe('0');
		expect(HYBRID_SEARCH_PREF_KEY).toBe('Margin.hybridSearch');
	});
});

describe('the status line', () => {
	const status = (change: object) => parseHybridStatus({ ...RAW, ...change });
	const downloading: DownloadItem = {
		doneBytes: 1,
		id: 'embedding',
		label: 'Meaning-search model',
		message: '',
		role: 'embedding',
		secondsLeft: null,
		state: 'downloading',
		totalBytes: 2,
		use: true
	};

	it('reads the store answer and refuses another shape', () => {
		expect(status({})).toMatchObject({
			embedded: 4120,
			mode: 'on',
			modelFile: 'present',
			queued: 5680
		});
		expect(parseHybridStatus(null)).toBeNull();
		expect(status({ model_file: undefined })).toBeNull();
		expect(status({ mode: 'maybe' })).toBeNull();
		expect(status({ queued_pages: -1 })).toBeNull();
	});

	it('says Off, On, not downloaded, and the real counts while indexing', () => {
		expect(hybridStatusLine(status({ mode: 'off' }), null)).toBe('Off');
		expect(hybridStatusLine(status({ queued_messages: 0, queued_pages: 0 }), null)).toBe('On');
		expect(hybridStatusLine(status({ model_file: 'missing' }), null)).toBe(
			'Model not downloaded: words only'
		);
		expect(hybridStatusLine(status({}), null)).toBe('Indexing old chats: 4,120 of 9,800');
		expect(hybridStatusLine(status({ model_file: 'missing' }), downloading)).toBe(
			'Downloading the model: words only for now'
		);
		// a model file that was just downloaded and is not started yet is not a problem to report
		expect(
			hybridStatusLine(status({ model: 'missing', queued_messages: 0, queued_pages: 0 }), null)
		).toBe('On');
		expect(
			hybridStatusLine(
				status({ reason: 'the embedding model file does not match its checksum' }),
				null
			)
		).toBe('Model file does not match: words only');
		expect(hybridStatusLine(null, null)).toBe('The chat store did not answer.');
	});
});

describe('removeMeaningIndex', () => {
	const reply = (status: number, body: object) =>
		new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' }, status });

	it('POSTs with the page token and asks once more, with a fresh token, after a 403', async () => {
		const { removeMeaningIndex } = await import('#lib/services/hybrid-search.service.ts');
		const seen: { headers: Record<string, string>; method: string; url: string }[] = [];
		const answers = [
			reply(200, { token: 'first' }),
			reply(403, { error: 'stale' }),
			reply(200, { token: 'second' }),
			reply(200, { removed: true })
		];

		vi.stubGlobal(
			'fetch',
			vi.fn((url: string, init?: RequestInit) => {
				seen.push({
					headers: Object.fromEntries(new Headers(init?.headers).entries()),
					method: init?.method ?? 'GET',
					url
				});

				return Promise.resolve(answers.shift() ?? reply(500, {}));
			})
		);

		try {
			await removeMeaningIndex();
		} finally {
			vi.unstubAllGlobals();
		}

		const posts = seen.filter((call) => call.method === 'POST');

		expect(posts).toHaveLength(2);
		expect(posts.every((call) => call.url.endsWith('/api/search/hybrid/remove'))).toBe(true);
		expect(posts.map((call) => call.headers['x-margin-ui'])).toEqual(['first', 'second']);
		expect(seen.filter((call) => call.url.endsWith('/api/ui-token'))).toHaveLength(2);
	});

	it('gives up after the second 403 instead of asking forever', async () => {
		const { removeMeaningIndex } = await import('#lib/services/hybrid-search.service.ts');
		const methods: string[] = [];
		const fetchFn = vi.fn((url: string, init?: RequestInit) => {
			methods.push(init?.method ?? 'GET');

			return Promise.resolve(
				url.endsWith('/api/ui-token') ? reply(200, { token: 'x' }) : reply(403, { error: 'no' })
			);
		});

		vi.stubGlobal('fetch', fetchFn);

		try {
			await expect(removeMeaningIndex()).rejects.toBeInstanceOf(Error);
		} finally {
			vi.unstubAllGlobals();
		}

		expect(methods.filter((method) => method === 'POST')).toHaveLength(2);
	});
});

describe('modelNeedsDownload', () => {
	it('is true for a missing model file or a file that is not the expected one, false otherwise and while unknown', () => {
		const status = (change: object) => parseHybridStatus({ ...RAW, ...change });

		expect(modelNeedsDownload(status({ model_file: 'missing' }))).toBe(true);
		expect(
			modelNeedsDownload(status({ reason: 'the embedding model file does not match its checksum' }))
		).toBe(true);
		expect(modelNeedsDownload(status({}))).toBe(false);
		expect(modelNeedsDownload(null)).toBe(false);
	});
});
