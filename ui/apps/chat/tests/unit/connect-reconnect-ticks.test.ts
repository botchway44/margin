import { connectorEntries } from '#lib/stores/connector-entries.svelte.ts';
import { describe, expect, it } from 'vitest';

describe('reconnecting an account ticks what it allows now', () => {
	it('includes Sheets: edit when the account has it (it was dropped from the dialog once: the list of services was written out by hand)', () => {
		connectorEntries.startConnect({ connectedAt: null, email: 'a@x.com', needsReconnect: false, scopes: ['drive', 'sheets_edit'] });

		expect(connectorEntries.reconnect?.permissions).toEqual(['drive', 'sheets_edit']);

		connectorEntries.startConnect({ connectedAt: null, email: 'a@x.com', needsReconnect: false, scopes: ['gmail', 'drive'] });

		expect(connectorEntries.reconnect?.permissions).toEqual(['gmail', 'drive']);
	});

	it('adds the one service the person was sent here to add, and a new account has no reconnect at all', () => {
		connectorEntries.startConnect({ connectedAt: null, email: 'a@x.com', needsReconnect: false, scopes: ['gmail'] }, { add: 'sheets_edit' });

		expect(connectorEntries.reconnect).toMatchObject({ add: 'sheets_edit', permissions: ['gmail'] });

		connectorEntries.startConnect();

		expect(connectorEntries.reconnect).toBeNull();
	});
});
