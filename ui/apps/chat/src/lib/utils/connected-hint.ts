/**
 * One short line for the model's context: which connected sources (accounts the person signed in) it can use, what each
 * account allowed, and the tools that reach them. Built from the chat store's connector list (GET /api/connectors), so it
 * knows no source by name: a new connector appears here with no change. Only labels, account names and tool names are
 * used, never a token. Empty when nothing is connected.
 */
import type { ConnectorInfo } from '#lib/utils/connectors.ts';

export function connectedSourcesHint(connectors: ConnectorInfo[], offered: ReadonlySet<string>): string {
	const parts: string[] = [];
	const tools = new Set<string>();

	for (const connector of connectors) {
		const usable = connector.tools.filter((name) => offered.has(name));
		const accounts = connector.accounts.filter((a) => a.ok);

		if (!connector.hasAccounts || !accounts.length || !usable.length) continue;

		const who = accounts.map((a) => (a.description ? `${a.id} (${a.description})` : a.id)).join(', ');

		parts.push(`${connector.label}${connector.readOnly ? ' read-only' : ''}: ${who}`);
		for (const name of usable) tools.add(name);
	}

	if (!parts.length) return '';

	return `Connected sources: ${parts.join('; ')}. Tools: ${[...tools].join(', ')}. Use them first for questions about these, not the disk or browser.`;
}
