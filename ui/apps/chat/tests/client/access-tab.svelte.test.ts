// The Access tab of Edit task renders one section per connector the store offers and knows no connector by name:
// a made-up "notes" connector gets its checkboxes, its description line and its "switches off" note with no change to the component.
import { tick } from 'svelte';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import AccessTabHarness from './components/AccessTabHarness.svelte';
import { NOTES, STORE_CONNECTORS } from '../unit/connectors-fixture.ts';
import type { ConnectorInfo } from '#lib/utils/connectors.ts';

const web = STORE_CONNECTORS.find((c) => c.id === 'web')!;
const sandbox = STORE_CONNECTORS.find((c) => c.id === 'sandbox')!;
const draft = (screen: ReturnType<typeof render>) => JSON.parse(screen.getByTestId('draft').element().textContent ?? '[]');

describe('Access tab', () => {
	it('shows one section per connector with its own description, and a fake second connector needs no component change', async () => {
		const screen = render(AccessTabHarness, { connectors: [web, sandbox, NOTES], initial: [{ connector: 'web' }] });

		await tick();
		const sections = screen.container.querySelectorAll('[data-testid="access-connector"]');

		expect([...sections].map((s) => s.getAttribute('data-connector'))).toEqual(['web', 'sandbox', 'notes']);
		expect(screen.container.textContent).toContain('Reads the notebooks you tick.');
		expect(screen.container.textContent).toContain('Plain text notes'); // the account's own description line
		expect(screen.container.querySelectorAll('[data-testid="access-account"]').length).toBe(2);
	});

	it('ticking an account grants it with exactly that account; unticking the last removes the grant; a toggle grants a connector', async () => {
		const screen = render(AccessTabHarness, { connectors: [web, NOTES], initial: [] });

		await tick();
		(screen.container.querySelectorAll('[data-testid="access-account"]')[1] as HTMLElement).click();
		await tick();
		expect(draft(screen)).toEqual([{ accounts: ['work'], connector: 'notes' }]);
		(screen.container.querySelector('[data-testid="access-toggle"]') as HTMLElement).click();
		await tick();
		expect(draft(screen)).toContainEqual({ connector: 'web' });
		(screen.container.querySelectorAll('[data-testid="access-account"]')[1] as HTMLElement).click();
		await tick();
		expect(draft(screen)).toEqual([{ connector: 'web' }]);
	});

	it('says what a connector switches off while it is granted, and that another one is switched off', async () => {
		const screen = render(AccessTabHarness, { connectors: [web, sandbox, NOTES], initial: [{ connector: 'sandbox' }, { accounts: ['work'], connector: 'notes' }] });

		await tick();
		expect(screen.container.querySelector('[data-testid="access-excludes"]')?.textContent).toContain('no Sandbox machine');
		expect(screen.container.querySelector('[data-connector="sandbox"] [data-testid="access-switched-off"]')?.textContent).toContain('Notebooks');
	});

	it('a connector that is not set up says so instead of showing controls', async () => {
		const notReady: ConnectorInfo = { ...NOTES, accounts: [], setupNeeded: 'Connect a notebook first.' };
		const screen = render(AccessTabHarness, { connectors: [notReady], initial: [] });

		await tick();
		expect(screen.container.querySelector('[data-testid="access-setup"]')?.textContent).toBe('Connect a notebook first.');
		expect(screen.container.querySelectorAll('[data-testid="access-account"]').length).toBe(0);
	});

	it('a connector that is not set up and names a setup page offers a Set up button; one without a page does not', async () => {
		const withPage: ConnectorInfo = { ...sandbox, setupNeeded: 'Needs a container engine. Open its setup to get one.', setupRoute: '/runtime' };
		const screen = render(AccessTabHarness, { connectors: [withPage, { ...web, setupNeeded: 'Something else.', setupRoute: '' }], initial: [] });

		await tick();
		const links = screen.container.querySelectorAll('[data-testid="access-setup-link"]');

		expect(links.length).toBe(1);
		expect(links[0].textContent?.trim()).toBe('Set up');
		expect(screen.container.querySelector('[data-connector="sandbox"] [data-testid="access-setup-link"]')).not.toBeNull();
	});

	it('shows skeletons while loading and a retry when the list did not load', async () => {
		const loading = render(AccessTabHarness, { connectors: [], loaded: false });

		await tick();
		expect(loading.container.querySelector('[data-testid="access-loading"]')).not.toBeNull();
		expect(loading.container.querySelectorAll('[data-testid="skeleton"]').length).toBeGreaterThan(0);
		loading.unmount();

		let retried = 0;
		const failed = render(AccessTabHarness, { connectors: [], error: 'the chat store said 500', onretry: () => (retried += 1) });

		await tick();
		expect(failed.container.querySelector('[data-testid="access-error"]')?.textContent).toContain('the chat store said 500');
		(failed.container.querySelector('[data-testid="access-retry"]') as HTMLElement).click();
		expect(retried).toBe(1);
	});
});
