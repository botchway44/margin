import { disconnectGoogle, listGoogleAccounts, removeGoogleClient } from '#lib/services/google.service.ts';
import { accountLine, type GoogleAccountRow,matchesFilter } from '#lib/utils/google-tool.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

/** A tiny fake store: accounts in a list, disconnect removes one by email, like /api/google/*. */
function fakeStore(initial: GoogleAccountRow[]) {
	let accounts = [...initial];

	const calls: string[] = [];

	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string, init?: { body?: string }) => {
			calls.push(url.replace(/^.*\/api/, '/api'));

			if (url.endsWith('/api/ui-token')) return Response.json({ token: 'test-token' }); // the page asks for its token first

			if (url.endsWith('/api/google/accounts')) return Response.json({ accounts });

			if (url.endsWith('/api/google/disconnect')) {
				const email = JSON.parse(init?.body ?? '{}').email;

				accounts = accounts.filter((a) => a.email !== email);

				return Response.json({ ok: true });
			}

			return Response.json({ ok: true });
		})
	);

	return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('several Google accounts', () => {
	const two: GoogleAccountRow[] = [
		{ connectedAt: 1_700_000_000, email: 'ann@x.com', needsReconnect: false, scopes: ['gmail'] },
		{ connectedAt: 1_700_000_500, email: 'bob@y.com', needsReconnect: true, scopes: ['gmail', 'calendar'] }
	];

	it('lists every account as its own row, each with its own line', async () => {
		fakeStore(two);
		const rows = await listGoogleAccounts();

		expect(rows.map((r) => r.email)).toEqual(['ann@x.com', 'bob@y.com']);
		expect(accountLine(rows[0]!)).toContain('Gmail');
		expect(accountLine(rows[1]!)).toContain('sign-in expired');
		expect(rows.filter((r) => matchesFilter(r.email, 'bob'))).toHaveLength(1);
	});

	it('disconnecting one account leaves the other, and never touches the client file', async () => {
		const calls = fakeStore(two);

		await disconnectGoogle('ann@x.com');
		expect((await listGoogleAccounts()).map((r) => r.email)).toEqual(['bob@y.com']);
		expect(calls.some((c) => c.includes('/client/remove'))).toBe(false);
	});

	it('removing the client file is its own call', async () => {
		const calls = fakeStore(two);

		await removeGoogleClient();
		expect(calls).toEqual(['/api/google/client/remove']);
	});
});
