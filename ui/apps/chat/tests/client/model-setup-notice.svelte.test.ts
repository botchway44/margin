import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import ModelSetupNotice from '#lib/components/app/misc/ModelSetupNotice.svelte';
import type { ModelsState } from '#lib/services/models-state.service.ts';
import { modelsStateStore } from '#lib/stores/models-state.svelte.ts';

// C-333 S1: ONE sentence and ONE button where a dead chat would be. The store's state decides; the button asks the desktop app for the chooser.
const WORDS = {
	down: 'The chat model will not start.',
	'missing-file': 'The model file Margin used is gone.',
	'no-model': 'Margin has no model to chat with yet.'
} as const;

/** The notice is shown for what the store says; the store poll is answered here so a real store cannot change it. */
function storeSays(body: ModelsState) {
	vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(body))));
}

afterEach(() => {
	vi.unstubAllGlobals();
	window.desktop = undefined;
	modelsStateStore.current = null;
});

describe('ModelSetupNotice (C-333)', () => {
	for (const reason of ['no-model', 'missing-file', 'down'] as const) {
		it(`${reason}: one sentence, one button, and the button opens the chooser with that reason`, async () => {
			const openChooser = vi.fn().mockResolvedValue({ ok: true });

			window.desktop = { models: { openChooser } };
			storeSays({ gaveUp: reason === 'down', state: reason, words: WORDS[reason] });
			const screen = render(ModelSetupNotice);

			await expect.poll(() => screen.container.querySelector('[data-testid="model-setup-notice"]')).not.toBeNull();
			expect(screen.getByTestId('model-setup-words').element().textContent).toBe(WORDS[reason]);
			expect(screen.container.querySelectorAll('button')).toHaveLength(1);
			expect(screen.getByTestId('model-setup-button').element().textContent?.trim()).toBe('Set up a model');
			await screen.getByTestId('model-setup-button').click();
			await tick();
			expect(openChooser).toHaveBeenCalledExactlyOnceWith({ reason });
		});
	}

	it('says so when the chooser could not open, and the button stays', async () => {
		window.desktop = { models: { openChooser: vi.fn().mockResolvedValue({ ok: false }) } };
		storeSays({ gaveUp: false, state: 'no-model', words: WORDS['no-model'] });
		const screen = render(ModelSetupNotice);

		await expect.poll(() => screen.container.querySelector('[data-testid="model-setup-button"]')).not.toBeNull();
		await screen.getByTestId('model-setup-button').click();
		await expect.poll(() => screen.container.querySelector('[data-testid="model-setup-failed"]')).not.toBeNull();
		expect(screen.container.querySelector('[data-testid="model-setup-button"]')).not.toBeNull();
	});

	it('in a plain browser there is no desktop to open the chooser: the sentence says where to go and no dead button is drawn', async () => {
		storeSays({ gaveUp: false, state: 'no-model', words: WORDS['no-model'] });
		const screen = render(ModelSetupNotice);

		await expect.poll(() => screen.container.querySelector('[data-testid="model-setup-notice"]')).not.toBeNull();
		expect(screen.container.querySelector('button')).toBeNull();
		expect(screen.getByTestId('model-setup-browser').element().textContent).toBe('Open the Margin app to set up a model.');
	});

	for (const state of ['ok', 'loading', 'failing'] as const) {
		it(`nothing is drawn while the model is ${state}`, async () => {
			storeSays({ gaveUp: true, state, words: '' });
			const screen = render(ModelSetupNotice);

			await tick();
			await new Promise((resolve) => setTimeout(resolve, 100));
			expect(screen.container.querySelector('[data-testid="model-setup-notice"]')).toBeNull();
		});
	}

	it('down while Margin is still retrying draws nothing: Home keeps its own line', async () => {
		storeSays({ gaveUp: false, state: 'down', words: '' });
		const screen = render(ModelSetupNotice);

		await tick();
		await new Promise((resolve) => setTimeout(resolve, 100));
		expect(screen.container.querySelector('[data-testid="model-setup-notice"]')).toBeNull();
	});
});
