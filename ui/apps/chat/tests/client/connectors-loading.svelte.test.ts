// The Connectors page must not claim "Not connected" before the store has answered (C-402): skeleton while it waits, the error after 15 s of silence,
// and the Google row only once the store really said there is no account.
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import ConnectorsListHarness from './components/ConnectorsListHarness.svelte';
import { connectorEntries } from '#lib/stores/connector-entries.svelte.ts';
import { LOAD_TIMEOUT_MS } from '#lib/utils/store-timeout.ts';

const never = vi.hoisted(() => ({ answer: false }));

vi.mock('#lib/services/google.service.ts', async (original) => ({
	...(await original<object>()),
	disconnectGoogle: vi.fn(),
	getGoogleClient: vi.fn(() => (never.answer ? Promise.resolve({ configured: false }) : new Promise(() => {}))),
	listGoogleAccounts: vi.fn(() => (never.answer ? Promise.resolve([]) : new Promise(() => {}))),
	removeGoogleClient: vi.fn(),
	uploadGoogleClient: vi.fn()
}));
vi.mock('#lib/services/connectors.service.ts', async (original) => ({ ...(await original<object>()), getConnectorHealth: vi.fn(() => (never.answer ? Promise.resolve([]) : new Promise(() => {}))) }));

const text = (screen: ReturnType<typeof render>) => screen.container.textContent ?? '';

describe('Connectors page while the store has not answered', () => {
	beforeEach(() => {
		connectorEntries.loaded = false;
		connectorEntries.loadError = '';
		connectorEntries.accounts = [];
		connectorEntries.client = null;
	});
	afterEach(() => vi.useRealTimers());

	it('shows the skeleton, never the Google row, and the error with a retry after 15 s of silence', async () => {
		never.answer = false;
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		const screen = render(ConnectorsListHarness);

		await tick();
		expect(screen.container.querySelector('[data-testid="connectors-loading"]')).not.toBeNull();
		expect(text(screen)).not.toContain('Not connected');
		await vi.advanceTimersByTimeAsync(LOAD_TIMEOUT_MS + 500);
		await tick();
		expect(screen.container.querySelector('[data-testid="connectors-error"]')).not.toBeNull();
		expect(screen.container.querySelector('[data-testid="connectors-retry"]')).not.toBeNull();
		expect(text(screen)).not.toContain('Not connected');
	});

	it('a store that answers with no accounts shows the Google row as Not connected (the true state)', async () => {
		never.answer = true;
		const screen = render(ConnectorsListHarness);

		await vi.waitFor(() => expect(text(screen)).toContain('Not connected'), { timeout: 5000 });
		expect(screen.container.querySelector('[data-testid="connectors-loading"]')).toBeNull();
		expect(screen.container.querySelector('[data-testid="connectors-error"]')).toBeNull();
	});

	it('lists the built-in Whiteboard beside Google once the store has answered, with its own words and status', async () => {
		never.answer = true;
		const screen = render(ConnectorsListHarness);

		await vi.waitFor(() => expect(screen.container.querySelector('[data-connector="board"]')).not.toBeNull(), { timeout: 5000 });

		const row = screen.container.querySelector('[data-connector="board"]');

		expect(row?.textContent).toContain('Whiteboard');
		expect(row?.textContent).toContain("Read, add to and clear a chat's whiteboard");
		expect(row?.getAttribute('data-status')).toBe('connected');
	});
});
