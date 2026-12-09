import { SettingsFieldType } from '#lib/enums/settings.enums.ts';
import { createSettingsAutosave } from '#lib/stores/settings-autosave.svelte.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const FIELDS: SettingsFieldConfig[] = [
	{ isPositiveInteger: true, key: 'pdfDpi', label: 'PDF resolution', min: 1, type: SettingsFieldType.INPUT }
];

function setup(settle: () => Promise<string | null> = async () => null) {
	const applied: Record<string, string | number | boolean>[] = [];
	const retried = vi.fn();
	const autosave = createSettingsAutosave({
		apply: (updates) => applied.push(updates),
		fields: FIELDS,
		labelOf: (key) => (key === 'pdfDpi' ? 'PDF resolution' : key),
		retry: retried,
		savedForMs: 1000,
		settle
	});

	return { applied, autosave, retried };
}

describe('settings autosave', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('saves a change at once and shows Saved, which goes away by itself', async () => {
		const { applied, autosave } = setup();

		expect(autosave.status).toBe('idle');
		await autosave.change('sendOnEnter', true);

		expect(applied).toEqual([{ sendOnEnter: true }]);
		expect(autosave.status).toBe('saved');
		vi.advanceTimersByTime(1100);
		expect(autosave.status).toBe('idle');
	});

	it('says which setting failed to reach the file, and Retry sends it again', async () => {
		let fail: string | null = 'The chat store did not answer';

		const { autosave, retried } = setup(async () => fail);

		await autosave.change('sendOnEnter', true);
		expect(autosave.status).toBe('failed');
		expect(autosave.message).toContain('sendOnEnter');
		expect(autosave.message).toContain('The chat store did not answer');

		fail = null;
		await autosave.retry();
		expect(retried).toHaveBeenCalledOnce();
		expect(autosave.status).toBe('saved');
	});

	it('does not save a value that is not valid, and says why', async () => {
		const { applied, autosave } = setup();

		await autosave.change('pdfDpi', 'abc');

		expect(applied).toEqual([]);
		expect(autosave.status).toBe('failed');
		expect(autosave.message).toMatch(/PDF resolution needs a number/);
		expect(autosave.canRetry).toBe(false);
	});

	it('a later success clears an earlier failure', async () => {
		const { autosave } = setup();

		await autosave.change('pdfDpi', 'abc');
		await autosave.change('pdfDpi', '300');
		expect(autosave.status).toBe('saved');
	});
});
