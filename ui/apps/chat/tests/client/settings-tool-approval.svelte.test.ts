// "Approve tool calls" changed its default from everything to the opened folder. The settings store's load path
// keeps an install that never stored a level on 'all' (stored once, with a one-time note); a new install, and an
// install whose stored settings cannot be read, read the new default.

import { CONFIG_LOCALSTORAGE_KEY } from '#lib/constants/index.ts';
import { appStorage } from '#lib/services/app-storage.ts';
import { SettingsService } from '#lib/services/settings.service.ts';
import { settingsStore } from '#lib/stores/settings/index.svelte.ts';
import { FENCE_APPROVAL_NOTE } from '#lib/utils/fence-words.ts';
import { toast } from 'svelte-sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

function persisted(): Record<string, unknown> {
	return JSON.parse(appStorage.getItem(CONFIG_LOCALSTORAGE_KEY) ?? '{}');
}

function load(stored: string | null) {
	if (stored === null) appStorage.removeItem(CONFIG_LOCALSTORAGE_KEY);
	else appStorage.setItem(CONFIG_LOCALSTORAGE_KEY, stored);

	settingsStore.initialize();
	vi.advanceTimersByTime(2500);
}

describe('the stored level for "Approve tool calls"', () => {
	let info: ReturnType<typeof vi.spyOn>;

	beforeEach(() => {
		vi.useFakeTimers();
		info = vi.spyOn(toast, 'info').mockReturnValue(1);
		vi.spyOn(console, 'warn').mockImplementation(() => {});
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
		appStorage.removeItem(CONFIG_LOCALSTORAGE_KEY);
	});

	it('gives a new install the opened folder and stores nothing', () => {
		load(null);

		expect(settingsStore.config.toolApproval).toBe('folder');
		expect(persisted().toolApproval).toBeUndefined();
		expect(info).not.toHaveBeenCalled();
	});

	it('keeps an install that never stored a level on everything, stores it, and says so once', () => {
		load(JSON.stringify({ theme: 'dark' }));

		expect(settingsStore.config.toolApproval).toBe('all');
		expect(persisted().toolApproval).toBe('all');
		expect(info).toHaveBeenCalledTimes(1);
		expect(info).toHaveBeenCalledWith(FENCE_APPROVAL_NOTE);

		// the next start finds the stored level: no second note
		load(appStorage.getItem(CONFIG_LOCALSTORAGE_KEY));
		expect(info).toHaveBeenCalledTimes(1);
	});

	it('keeps the level the person stored', () => {
		load(JSON.stringify({ toolApproval: 'ask' }));

		expect(settingsStore.config.toolApproval).toBe('ask');
		expect(persisted().toolApproval).toBe('ask');
		expect(info).not.toHaveBeenCalled();
	});

	it('counts settings that cannot be read as a first visit: the opened folder, never everything', () => {
		load('{ not json');

		expect(SettingsService.loadConfig().isFirstVisit).toBe(true);
		expect(settingsStore.config.toolApproval).toBe('folder');
		expect(info).not.toHaveBeenCalled();
	});

	it.each(['', '[]', 'null', '"x"', '5'])(
		'counts a stored value that is not a settings object (%j) as a first visit: never everything',
		(raw) => {
			load(raw);

			expect(SettingsService.loadConfig().isFirstVisit).toBe(true);
			expect(settingsStore.config.toolApproval).toBe('folder');
			expect(info).not.toHaveBeenCalled();
		}
	);
});
