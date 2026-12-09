import { tick } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import HomeSystemsRow from './components/HomeSystemsRowHarness.svelte';
import type { ModelRetryState, PartState, SystemsState } from '#lib/services/systems.service.ts';

// C-172: Home's Systems line while the model fails: countdown, then Down with a Restart button. The real flow is desktop/test/home-model-retry.mjs.
const part = (running: boolean, extra: Partial<PartState> = {}): PartState => ({ actions: ['restart', 'stop'], running, ...extra });
const systems = (model: PartState): SystemsState => ({ controlsMissing: false, desktop: true, model, sandbox: part(true), search: part(false), store: part(true), traces: part(false) });
const retry = (phase: ModelRetryState['phase'], attempt: number, nextInSeconds: number | null): ModelRetryState => ({ attempt, nextInSeconds, of: 3, phase });

async function show(model: PartState, onrestart = vi.fn()) {
	const screen = render(HomeSystemsRow, { onrestart, systems: systems(model) });

	await tick();

	return { onrestart, screen };
}

describe('Home Systems line while the chat model fails', () => {
	it('retrying: says the try and the seconds, with a pulsing grey dot and no button', async () => {
		const { screen } = await show(part(true, { health: 'failing', retry: retry('retrying', 1, 15) }));
		const line = screen.getByTestId('home-systems-attention').element();

		expect(line.textContent).toContain('Retrying the chat model: try 2 of 3, next in 15s.');
		expect(line.querySelector('[data-testid="status-dot"]')?.getAttribute('data-state')).toBe('starting');
		expect(screen.getByTestId('home-model-restart').query()).toBeNull();
	});

	it('gave up: says Down with a red dot and a Restart button that asks for a restart', async () => {
		const { onrestart, screen } = await show(part(true, { health: 'failing', retry: retry('gave_up', 3, null) }));
		const line = screen.getByTestId('home-systems-attention').element();

		expect(line.textContent).toContain('Down: the chat model did not come back after 3 tries');
		expect(line.querySelector('[data-testid="status-dot"]')?.getAttribute('data-state')).toBe('down');

		const button = screen.getByTestId('home-model-restart');

		expect(button.element().textContent?.trim()).toBe('Restart');
		await button.click();
		expect(onrestart).toHaveBeenCalledWith('restart');
	});

	it('a stopped model offers Start, not Restart', async () => {
		const { onrestart, screen } = await show(part(false, { actions: ['start'], health: 'down', retry: retry('gave_up', 3, null) }));
		const button = screen.getByTestId('home-model-restart');

		expect(button.element().textContent?.trim()).toBe('Start');
		await button.click();
		expect(onrestart).toHaveBeenCalledWith('start');
	});

	it('a healthy model shows no line and no button', async () => {
		const { screen } = await show(part(true, { health: 'ok', retry: retry('idle', 0, null) }));

		expect(screen.getByTestId('home-systems-attention').query()).toBeNull();
		expect(screen.getByTestId('home-model-restart').query()).toBeNull();
	});
});
