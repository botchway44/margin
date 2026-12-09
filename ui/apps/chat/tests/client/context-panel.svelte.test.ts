// Guards how the context view opens: a phone shows it in the gauge's drawer, while a wider screen opens the side panel on
// its Context tab with one click (not on hover); there is no popover.

import ChatFormContextGauge from '#lib/components/app/chat/ChatForm/ChatFormContextGauge/ChatFormContextGauge.svelte';
import ContextGaugeDrawer from '#lib/components/app/chat/ChatForm/ChatFormContextGauge/ContextGaugeDrawer.svelte';
import { gaugePopup } from '#lib/components/app/chat/ChatForm/ChatFormContextGauge/gauge-popup.svelte.ts';
import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

const PHONE = { height: 844, width: 390 };
const DESKTOP = { height: 900, width: 1280 };

describe('context view', () => {
	beforeEach(async () => {
		gaugePopup.open = false;
		sidePanel.close();
		sidePanel.tab = 'files';
	});

	afterEach(async () => {
		gaugePopup.open = false;
		sidePanel.close();
		await page.viewport(DESKTOP.width, DESKTOP.height);
	});

	it('shows the view in a drawer on a phone', async () => {
		await page.viewport(PHONE.width, PHONE.height);

		const screen = render(ContextGaugeDrawer);

		gaugePopup.open = true;

		await expect.element(screen.getByRole('heading', { name: 'Context' })).toBeVisible();
	});

	it('opens the side panel on its Context tab on click, not on hover, and no popover', async () => {
		await page.viewport(DESKTOP.width, DESKTOP.height);

		render(ChatFormContextGauge);

		const trigger = page.getByRole('button', { name: 'Context usage' });

		await trigger.hover();
		expect(sidePanel.isOpen).toBe(false);

		await trigger.click();
		await expect.poll(() => sidePanel.isOpen && sidePanel.tab === 'context').toBe(true);
		expect(page.getByRole('dialog').elements().length).toBe(0);
		expect(gaugePopup.open).toBe(false);
	});
});
