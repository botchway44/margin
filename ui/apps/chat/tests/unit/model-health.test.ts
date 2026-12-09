import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { CatchupState } from '#lib/services/catchup.service.ts';
import type { SystemsState } from '#lib/services/systems.service.ts';
import { catchupNotice, systemsHealth } from '#lib/utils/home-brief.ts';
import { FAILING_HOME, FAILING_REASON, FAILING_WORDS, isModelFailure, modelDot, modelHealthOf, modelStatus } from '#lib/utils/model-health.ts';

// C-119: the model can be ALIVE and still fail every request. Every screen reads the one state from utils/model-health.ts.
const part = (running: boolean, health?: 'ok' | 'loading' | 'failing' | 'down') => ({ actions: ['restart' as const, 'stop' as const], health, running });
const systems = (model: ReturnType<typeof part>): SystemsState => ({ controlsMissing: false, desktop: true, model, sandbox: part(true), search: part(false), store: part(true), traces: part(false) });

describe('the model state', () => {
	it('is failing when the process runs but the store says it cannot answer (not green)', () => {
		expect(modelHealthOf(part(true, 'failing'))).toBe('failing');
		expect(modelStatus(part(true, 'failing'), false, 'Running since 12:04')).toEqual({ hint: FAILING_REASON, text: FAILING_WORDS, tone: 'bad' });
		expect(FAILING_WORDS).toBe('Running but failing');
		expect(FAILING_REASON).toBe('The model server is on but cannot answer. This usually clears after a restart.');
	});

	it('keeps the old behaviour when the store says nothing: running is ok, stopped is down', () => {
		expect(modelStatus(part(true), false, 'Running since 12:04')).toEqual({ hint: 'Running since 12:04', text: 'Running', tone: 'good' });
		expect(modelStatus(part(true), true, 'x').text).toBe('Answering');
		expect(modelStatus(part(false), false, 'x')).toEqual({ text: 'Stopped', tone: 'bad' });
	});

	it('shows loading as a pulsing grey dot, never green and never red', () => {
		const loading = modelStatus(part(false, 'loading'), false, 'x');

		expect(loading.starting).toBe(true);
		expect(modelDot('loading')).toBe('starting');
		expect(modelDot('ok')).toBe('running');
		expect(modelDot('failing')).toBe('down');
		expect(modelDot('down')).toBe('down');
	});

	it('a process that does not answer is down even if an old health said ok', () => {
		expect(modelHealthOf(part(false, 'ok'))).toBe('down');
	});
});

describe('every place that shows the model uses the same state', () => {
	it('Home\'s Systems line is red and says what to do', () => {
		const health = systemsHealth(systems(part(true, 'failing')));

		expect(health.parts[0]).toEqual({ label: 'Model running but failing', ok: false });
		expect(health.attention[0]).toBe(FAILING_HOME);
		expect(systemsHealth(systems(part(true, 'ok'))).attention).toEqual([]);
	});

	it.each([
		['the Systems panel', 'components/app/systems/SystemsPanel.svelte', 'modelStatus('],
		['the activity chart', 'components/app/home/ModelActivityChart.svelte', "health === 'failing'"],
		['the chat error dialog', 'components/app/dialogs/DialogChatError.svelte', 'isModelFailure(message)']
	])('%s reads the shared helper', (_name, file, piece) => {
		expect(readFileSync(new URL(`../../src/lib/${file}`, import.meta.url), 'utf8')).toContain(piece);
	});

	it('no screen decides the model is healthy from the process alone', () => {
		const panel = readFileSync(new URL('../../src/lib/components/app/systems/SystemsPanel.svelte', import.meta.url), 'utf8');

		expect(panel).not.toContain('systems.model.running ?');
	});
});

describe('a real chat failure', () => {
	it('recognises llama-server\'s compute error and nothing ordinary', () => {
		expect(isModelFailure('Compute error.')).toBe(true);
		expect(isModelFailure('Server error (500): Internal Server Error')).toBe(true);
		expect(isModelFailure('Connection refused - server may be offline')).toBe(false);
		expect(isModelFailure('No response received from server. Please try again.')).toBe(false);
	});

	it('the dialog offers Restart for it and the chat store hears about it', () => {
		const dialog = readFileSync(new URL('../../src/lib/components/app/dialogs/DialogChatError.svelte', import.meta.url), 'utf8');
		const store = readFileSync(new URL('../../src/lib/stores/chat/index.svelte.ts', import.meta.url), 'utf8');

		expect(dialog).toContain("systemsAct('model', 'restart')");
		expect(dialog).toContain('model-restart');
		expect(store).toContain('reportModelFailure(state.message)');
	});
});

describe('Home does not keep a stale reason (C-121)', () => {
	const catchup = (extra: Partial<CatchupState>): CatchupState => ({ approved: true, enabled: true, jobId: 'j', nextRun: null, reason: '', runAt: null, runId: '1', schedule: 'every 2h', status: 'failed', todosAdded: 0, topics: [], version: 1, ...extra });

	it('offers Try again once the model answers again', () => {
		expect(catchupNotice(catchup({ reason: 'The chat model is back. Try again.', retry: true }))).toEqual({ kind: 'failed', retry: true, runId: '1', text: 'The chat model is back. Try again.' });
		expect(catchupNotice(catchup({ reason: 'It could not finish.' }))?.retry).toBeUndefined();
	});

	it('the Try again button runs the existing catch-up route (approval is kept by the store)', () => {
		const brief = readFileSync(new URL('../../src/lib/components/app/home/HomeBrief.svelte', import.meta.url), 'utf8');

		expect(brief).toContain('data-testid="catchup-retry"');
		expect(brief).toContain('onclick={onrefresh}');
	});
});
