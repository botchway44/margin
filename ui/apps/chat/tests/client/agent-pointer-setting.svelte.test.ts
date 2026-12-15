// Settings > Tools > "Show the agent's pointer in the browser": it reads the desktop app's setting, writes the person's change to the app, and is not offered
// where there is no live browser (the web page). State is asserted (what the app was told), not page text.
import '../../src/app.css';
import SettingsChatAgentPointer from '#lib/components/app/settings/SettingsChat/SettingsChatAgentPointer.svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

const setting = () => document.querySelector<HTMLElement>('[data-testid="agent-pointer-setting"]');
const box = () => document.querySelector<HTMLElement>('[data-testid="agent-pointer-setting"] button[role="checkbox"]');

function fakeApp(show: boolean) {
	const calls: { action: string; args?: Record<string, unknown> }[] = [];
	let held = show;

	Object.defineProperty(window, 'desktop', {
		configurable: true,
		value: {
			browser: {
				run: async (action: string, args?: Record<string, unknown>) => {
					calls.push({ action, args });

					if (action === 'cursorSet') held = args?.show === true;

					return { ok: true, show: held };
				}
			}
		}
	});

	return calls;
}

afterEach(() => {
	Reflect.deleteProperty(window, 'desktop');
});

describe('Show the agent pointer setting', () => {
	it('reads the app on open, and a click on the box writes the opposite to the app', async () => {
		const calls = fakeApp(true);

		render(SettingsChatAgentPointer);
		await vi.waitFor(() => expect(calls.map((c) => c.action)).toContain('cursorGet'));
		await tick();
		expect(box()?.getAttribute('aria-checked')).toBe('true');
		box()?.click();
		await vi.waitFor(() => expect(calls.at(-1)).toEqual({ action: 'cursorSet', args: { show: false } }));
		await vi.waitFor(() => expect(box()?.getAttribute('aria-checked')).toBe('false'));
		box()?.click();
		await vi.waitFor(() => expect(calls.at(-1)).toEqual({ action: 'cursorSet', args: { show: true } }));
	});

	it('opens unticked when the app holds it off', async () => {
		fakeApp(false);

		render(SettingsChatAgentPointer);
		await vi.waitFor(() => expect(box()?.getAttribute('aria-checked')).toBe('false'));
	});

	it('is not offered where there is no desktop app', async () => {
		render(SettingsChatAgentPointer);
		await tick();
		expect(setting()).toBeNull();
	});
});
