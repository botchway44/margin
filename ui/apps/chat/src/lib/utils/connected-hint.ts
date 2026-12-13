/**
 * One short line for the model's context: which connected sources (accounts the person signed in) it can use, what each
 * account allowed, and the tools that reach them. Built from the chat store's connector list (GET /api/connectors), so it
 * knows no source by name: a new connector appears here with no change. Only labels, account names and tool names are
 * used, never a token. Empty when nothing is connected.
 */
import type { ConnectorInfo } from '#lib/utils/connectors.ts';

const TOOL_PURPOSES: Record<string, string> = {
	calendar_list: 'events and meetings',
	gmail_search: 'email',
	gmail_read: 'email',
	drive_search: 'Drive files',
	drive_read: 'Drive files',
	sheets_info: 'spreadsheets: tabs, ranges, find a row',
	sheets_read: 'spreadsheets: tabs, ranges, find a row',
	sheets_search: 'spreadsheets: tabs, ranges, find a row',
	contacts_search: 'people and phone numbers',
	tasks_list: 'to-dos',
	google_accounts: 'which accounts are connected',
	sheets_update: 'change spreadsheet cells; the person approves each change first',
	figma_get_file: 'open or read a Figma file'
};

/** Tools that change the person's data (the store asks the person first). A source offering one is not "read-only". */
const CHANGE_TOOLS = new Set(['sheets_update']);

const TOOL_ORDER = Object.keys(TOOL_PURPOSES);

function toolRank(name: string): number {
	const index = TOOL_ORDER.indexOf(name);
	return index === -1 ? TOOL_ORDER.length : index;
}

export function connectedSourcesHint(
	connectors: ConnectorInfo[],
	offered: ReadonlySet<string>
): string {
	const lines: string[] = [];
	for (const connector of connectors) {
		// known tools in the measured order (the order of the table above), unknown ones after them in the order given
		const usable = connector.tools
			.filter((name) => offered.has(name))
			.sort((a, b) => toolRank(a) - toolRank(b));
		const accounts = connector.accounts.filter((a) => a.ok);
		if (!connector.hasAccounts || !accounts.length || !usable.length) continue;
		const account = accounts[0];
		const toolParts: string[] = [];
		let i = 0;
		while (i < usable.length) {
			const name = usable[i];
			const purpose = TOOL_PURPOSES[name];
			if (purpose) {
				const group = [name];
				let j = i + 1;
				while (j < usable.length && TOOL_PURPOSES[usable[j]] === purpose) {
					group.push(usable[j]);
					j++;
				}
				toolParts.push(`${group.join(' / ')} = ${purpose}`);
				i = j;
			} else {
				toolParts.push(name);
				i++;
			}
		}
		lines.push(
			`- ${connector.label} (account ${account.id}, ${usable.some((n) => CHANGE_TOOLS.has(n)) ? 'reads; changes only after the person approves' : 'read-only'}): ${toolParts.join('; ')}. Pass account="${account.id}".`
		);
	}
	if (!lines.length) return '';
	return `Connected sources (the person signed in; use these tools for them, not the browser, web or disk):\n${lines.join('\n')}`;
}
