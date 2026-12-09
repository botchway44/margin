import { describe, expect, it } from 'vitest';
import type { PartState, SystemsState } from '#lib/services/systems.service.ts';
import { systemsHealth } from '#lib/utils/home-brief.ts';
import { modelRetryLine, parseModelRetry } from '#lib/utils/model-health.ts';

// C-172: Home says what the model is doing while it fails: a countdown, then Down with a Restart button. Never amber, never silent.
const retry = (phase: 'idle' | 'retrying' | 'gave_up', attempt: number, nextInSeconds: number | null) => ({ attempt, nextInSeconds, of: 3, phase });
const part = (running: boolean, extra: Partial<PartState> = {}): PartState => ({ actions: ['restart', 'stop'], running, ...extra });
const systems = (model: ReturnType<typeof part>): SystemsState => ({ controlsMissing: false, desktop: true, model, sandbox: part(true), search: part(false), store: part(true), traces: part(false) });

describe('parseModelRetry', () => {
	it('reads the store answer and rejects anything else', () => {
		expect(parseModelRetry({ attempt: 1, nextInSeconds: 15, of: 3, phase: 'retrying' })).toEqual(retry('retrying', 1, 15));
		expect(parseModelRetry({ attempt: 3, nextInSeconds: null, of: 3, phase: 'gave_up' })).toEqual(retry('gave_up', 3, null));
		expect(parseModelRetry({ phase: 'weird' })).toBeUndefined();
		expect(parseModelRetry(null)).toBeUndefined();
		expect(parseModelRetry('x')).toBeUndefined();
	});
});

describe('modelRetryLine', () => {
	it('says the try number and the seconds, with a pulsing grey dot (shape + colour, never amber)', () => {
		expect(modelRetryLine('failing', retry('retrying', 1, 15))).toEqual({ dot: 'starting', restart: false, text: 'Retrying the chat model: try 2 of 3, next in 15s.' });
		expect(modelRetryLine('down', retry('retrying', 0, 5))?.text).toBe('Retrying the chat model: try 1 of 3, next in 5s.');
	});

	it('says Down after the last try, in red, and offers the restart', () => {
		expect(modelRetryLine('down', retry('gave_up', 3, null))).toEqual({ dot: 'down', restart: true, text: 'Down: the chat model did not come back after 3 tries, so Margin stopped trying.' });
	});

	it('has nothing to say when idle, when loading, or when there is no retry information', () => {
		expect(modelRetryLine('ok', retry('idle', 0, null))).toBeNull();
		expect(modelRetryLine('loading', retry('retrying', 1, 15))).toBeNull();
		expect(modelRetryLine('failing', undefined)).toBeNull();
	});
});

describe('Home systems health with a retry', () => {
	it('shows the countdown instead of the old one-liner', () => {
		const health = systemsHealth(systems(part(true, { health: 'failing', retry: retry('retrying', 1, 15) })));

		expect(health.attention[0]).toBe('Retrying the chat model: try 2 of 3, next in 15s.');
		expect(health.attentionDot).toBe('starting');
		expect(health.restart).toBeNull();
	});

	it('shows Down and a restart action after giving up; a stopped model offers Start', () => {
		const failing = systemsHealth(systems(part(true, { health: 'failing', retry: retry('gave_up', 3, null) })));

		expect(failing.attention[0]).toMatch(/^Down: /);
		expect(failing.attentionDot).toBe('down');
		expect(failing.restart).toBe('restart');

		const stopped = systemsHealth(systems(part(false, { actions: ['start'], health: 'down', retry: retry('gave_up', 3, null) })));

		expect(stopped.restart).toBe('start');
	});

	it('keeps the old sentences when the store says nothing about retrying', () => {
		const health = systemsHealth(systems(part(true, { health: 'failing' })));

		expect(health.attention[0]).toBe('The chat model is running but failing. Restart it from Systems.');
		expect(health.restart).toBeNull();
	});
});
