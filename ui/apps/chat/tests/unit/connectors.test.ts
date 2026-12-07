import {
	accessLines,
	accessMark,
	canonicalAccess,
	connectorsForModel,
	grantList,
	sameAccess,
	scheduleAccessGuard,
	setAccount,
	setConnector,
	switchedOffLabels
} from '#lib/utils/connectors.ts';
import { describe, expect, it } from 'vitest';
import { FAKE_CONNECTORS, NOTES, STORE_CONNECTORS } from './connectors-fixture.ts';

describe('grants', () => {
	it('compares access in one form: accounts lowercased and sorted, order ignored, an empty grant is no grant', () => {
		expect(sameAccess([{ connector: 'web' }, { accounts: ['B@x.com', 'a@x.com'], connector: 'notes' }], [{ accounts: ['a@x.com', 'b@x.com'], connector: 'notes' }, { connector: 'web' }])).toBe(true);
		expect(canonicalAccess([{ accounts: [], connector: 'notes' }])).toEqual([]);
		expect(sameAccess([{ connector: 'web' }], [{ connector: 'web' }, { connector: 'sandbox' }])).toBe(false);
	});

	it('turns a connector on and off, and ticks accounts; the grant goes with its last account', () => {
		const on = setConnector([], 'web', true);

		expect(on).toEqual([{ connector: 'web' }]);
		expect(setConnector(on, 'web', false)).toEqual([]);
		expect(setAccount([], 'notes', 'work', true)).toEqual([{ accounts: ['work'], connector: 'notes' }]);
		expect(setAccount([{ accounts: ['home', 'work'], connector: 'notes' }], 'notes', 'home', false)).toEqual([{ accounts: ['work'], connector: 'notes' }]);
		expect(setAccount([{ accounts: ['work'], connector: 'notes' }], 'notes', 'work', false)).toEqual([]);
	});

	it('keeps only plain {connector, accounts?} from what a model sent', () => {
		expect(grantList([{ connector: ' web ' }, { accounts: [' a ', 3, ''], connector: 'notes' }, {}, null, 'x'])).toEqual([{ connector: 'web' }, { accounts: ['a'], connector: 'notes' }]);
		expect(grantList('web')).toBeUndefined();
	});
});

describe('describing access, from the store list', () => {
	it('lists what applies in the store order and what is switched off', () => {
		const access = [{ accounts: ['work'], connector: 'notes' }, { connector: 'web' }, { connector: 'sandbox' }];

		expect(accessLines(access, FAKE_CONNECTORS)).toEqual(['Web (public sites)', 'Notebooks (read-only): work']);
		expect(switchedOffLabels(access, FAKE_CONNECTORS)).toEqual(['Sandbox machine']);
		expect(accessLines([{ connector: 'ghost' }], FAKE_CONNECTORS)).toEqual(['ghost']);
	});

	it('marks a row for access beyond what every task has', () => {
		expect(accessMark({ access: [{ connector: 'web' }, { connector: 'sandbox' }] }, STORE_CONNECTORS)).toBe('');
		expect(accessMark({ access: [{ connector: 'web' }, { connector: 'memory' }] }, STORE_CONNECTORS)).toBe(' · memory between runs');
	});

	it('describes every connector to the model without naming one in the app', () => {
		const text = connectorsForModel(FAKE_CONNECTORS);

		expect(text).toContain('- notes: Notebooks.');
		expect(text).toContain('On by default.');
		expect(connectorsForModel([])).toContain('could not be loaded');
	});
});

describe('scheduleAccessGuard', () => {
	const job = { name: 'Notebook digest', prompt: 'Summarise my notebook each morning', schedule: 'every 1d' };

	it('blocks a task that looks like it needs a connector with accounts but grants none, naming them', () => {
		const error = scheduleAccessGuard('schedule_create', job, [NOTES]);

		expect(error).toContain('Notebooks');
		expect(error).toContain('home, work');
		expect(scheduleAccessGuard('schedule_update', { ...job, access: [{ connector: 'web' }], id: 'j-1' }, [NOTES])).not.toBeNull();
	});

	it('lets it through when granted, when nothing suggests it, when there are no accounts, and for other tools', () => {
		expect(scheduleAccessGuard('schedule_create', { ...job, access: [{ accounts: ['work'], connector: 'notes' }] }, [NOTES])).toBeNull();
		expect(scheduleAccessGuard('schedule_create', { name: 'News', prompt: 'read the headlines', schedule: 'every 1d' }, [NOTES])).toBeNull();
		expect(scheduleAccessGuard('schedule_create', job, [{ ...NOTES, accounts: [] }])).toBeNull();
		expect(scheduleAccessGuard('schedule_list', {}, [NOTES])).toBeNull();
		expect(scheduleAccessGuard('schedule_update', { id: 'j-1', enabled: false }, [NOTES])).toBeNull();
	});
});

describe('the generic components name no connector', () => {
	it('has no Google or signed-in wording in the Access tab, the edit dialog, the approval card, the tool text or the helpers', async () => {
		const { readFileSync } = await import('node:fs');
		const files = [
			'src/lib/components/app/scheduled/AccessTab.svelte',
			'src/lib/components/app/scheduled/ScheduledJobEdit.svelte',
			'src/lib/components/app/scheduled/ScheduleApproveCard.svelte',
			'src/lib/utils/connectors.ts',
			'src/lib/utils/schedule-tool.ts',
			'src/lib/utils/schedule-edit.ts',
			'src/lib/utils/schedule-runs.ts'
		];

		for (const file of files) expect(readFileSync(file, 'utf8'), file).not.toMatch(/google|signedIn|signed-in|gmail/i);
	});
});
