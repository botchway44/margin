/** The store's own connector list (store/tests/connectors-describe.json: a store test keeps it equal to the registry), plus one
 *  made-up connector ("notes") the app has never heard of: the tests prove it works with no change to the app. */
import registry from '../../../../../store/tests/connectors-describe.json';
import type { ConnectorInfo } from '#lib/utils/connectors.ts';

export const NOTES: ConnectorInfo = {
	accounts: [
		{ description: 'Plain text notes', id: 'home', label: 'Home', note: '', ok: true },
		{ description: 'Plain text notes', id: 'work', label: 'Work', note: '', ok: true }
	],
	default: false,
	description: 'Reads the notebooks you tick.',
	excludes: [{ id: 'sandbox', label: 'Sandbox machine' }],
	hasAccounts: true,
	hint: '',
	id: 'notes',
	keywords: ['notebook'],
	label: 'Notebooks',
	maxAccounts: 5,
	readOnly: true,
	setupNeeded: null,
	setupRoute: '',
	tag: 'notes',
	tools: ['notes_read']
};

export const STORE_CONNECTORS: ConnectorInfo[] = registry;
export const FAKE_CONNECTORS: ConnectorInfo[] = [...registry, NOTES];
