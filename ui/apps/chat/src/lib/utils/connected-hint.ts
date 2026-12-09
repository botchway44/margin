/**
 * One short line for the model's context: which connected sources (accounts the person signed in) it can use, what each
 * account allowed, and the tools that reach them. Built from the chat store's connector list (GET /api/connectors), so it
 * knows no source by name: a new connector appears here with no change. Only labels, account names and tool names are
 * used, never a token. Empty when nothing is connected.
 */
import type { ConnectorInfo } from '#lib/utils/connectors.ts';

const HEADER = 'Connected sources (the person signed in; use these tools for them, not the browser, web or disk):';

export function connectedSourcesHint(connectors: ConnectorInfo[], offered: ReadonlySet<string>): string {
	const lines: string[] = [];

	for (const connector of connectors) {
		const usable = connector.tools.filter((name) => offered.has(name));
		const accounts = connector.accounts.filter((a) => a.ok);

		if (!connector.hasAccounts || !accounts.length || !usable.length) continue;

		const who = accounts.map((a) => (a.description ? `${a.id} (${a.description})` : a.id)).join(', ');
		const pass = accounts.map((a) => `"${a.id}"`).join(' or ');

		lines.push(`- ${connector.label} (account ${who}${connector.readOnly ? ', read-only' : ''}): ${usable.join(', ')}. Pass account=${pass}.`);
	}

	return lines.length ? [HEADER, ...lines].join('\n') : '';
}
