/**
 * Connectors: what a scheduled task may be given access to (the public web, the sandbox machine, a browser, an account
 * of some service, a notes file...). The chat store owns the list (store/src/chatstore/connectors/, GET /api/connectors) and this
 * file knows no connector by name: everything here works from that list, so a new connector shows up in the Access tab, the approval
 * card and the permissions block with no change to the app.
 */

export interface ConnectorAccount {
	id: string;
	label: string;
	description: string;
	/** false: listed but not usable until the person fixes it (the note says how). */
	ok: boolean;
	note: string;
}

export interface ConnectorInfo {
	id: string;
	label: string;
	/** One plain line, shown beside the toggle. */
	description: string;
	readOnly: boolean;
	hasAccounts: boolean;
	/** A task made without choosing has it. */
	default: boolean;
	maxAccounts: number;
	/** null when ready, else one plain sentence saying what to do first. */
	setupNeeded: string | null;
	hint: string;
	keywords: string[];
	accounts: ConnectorAccount[];
	/** What is NOT available to a task while this is granted. */
	excludes: { id: string; label: string }[];
	/** The names of the tools it gives a run (so a run's steps can be tied back to it). */
	tools: string[];
	tag: string;
	/** Tools that may be Blocked or Needs approval only (a change approved in the desktop approval window each time). */
	noAllow?: string[];
	/** Tools a scheduled task never gets: they work in a chat only. */
	chatOnly?: string[];
	/** Tools that only PREPARE a change; the person approves it in the desktop app window that the card under the result opens, so the chat shows no second "Allow once" card. */
	approvesInResult?: string[];
}

/** A connector whose every tool works in a chat only (the whiteboard): a scheduled task could be given it but would get nothing, so the Access tab does not offer it. */
export const jobCanUse = (connector: ConnectorInfo): boolean =>
	connector.tools.length === 0 || !connector.tools.every((tool) => connector.chatOnly?.includes(tool));

/** One grant on a job: `accounts` only for a connector that has accounts. */
export interface Grant {
	connector: string;
	accounts?: string[];
}

const cleanAccounts = (list: string[] | undefined): string[] => [...new Set((list ?? []).map((a) => a.trim().toLowerCase()).filter(Boolean))].sort();

/** The grants in one comparable form: no empty grant, accounts lowercased and sorted, ordered by connector id. */
export function canonicalAccess(access: Grant[] | undefined): Grant[] {
	const out: Grant[] = [];

	for (const grant of access ?? []) {
		if (grant.accounts === undefined) out.push({ connector: grant.connector });
		else if (cleanAccounts(grant.accounts).length) out.push({ accounts: cleanAccounts(grant.accounts), connector: grant.connector });
	}

	return out.sort((a, b) => a.connector.localeCompare(b.connector));
}

export const sameAccess = (a: Grant[] | undefined, b: Grant[] | undefined): boolean => JSON.stringify(canonicalAccess(a)) === JSON.stringify(canonicalAccess(b));

export const grantOf = (access: Grant[], id: string): Grant | undefined => access.find((g) => g.connector === id);

/** Turns a connector with no accounts on or off. */
export function setConnector(access: Grant[], id: string, on: boolean): Grant[] {
	const rest = access.filter((g) => g.connector !== id);

	return on ? [...rest, { connector: id }] : rest;
}

/** Ticks or unticks one account of a connector; the grant disappears with its last account. */
export function setAccount(access: Grant[], id: string, account: string, on: boolean): Grant[] {
	const set = new Set(grantOf(access, id)?.accounts ?? []);

	if (on) set.add(account);
	else set.delete(account);

	const rest = access.filter((g) => g.connector !== id);

	return set.size ? [...rest, { accounts: [...set].sort(), connector: id }] : rest;
}

/** The ids of the connectors that the held grants switch off. */
export function switchedOffIds(access: Grant[], connectors: ConnectorInfo[]): Set<string> {
	const held = new Set(access.map((g) => g.connector));

	return new Set(connectors.filter((c) => held.has(c.id)).flatMap((c) => c.excludes.map((e) => e.id)));
}

/** "Web (public sites)" or "Notebooks (read-only): work", one per grant that really applies, in the store's order. A grant for a
 *  connector the list lacks (the list did not load) is shown by its id: nothing is hidden. */
export function accessLines(access: Grant[] | undefined, connectors: ConnectorInfo[]): string[] {
	const grants = access ?? [];
	const gone = switchedOffIds(grants, connectors);
	const order = connectors.map((c) => c.id);
	const sorted = [...grants].sort((a, b) => (order.indexOf(a.connector) + 1 || 999) - (order.indexOf(b.connector) + 1 || 999));
	const lines = sorted
		.filter((g) => !gone.has(g.connector))
		.map((g) => {
			const info = connectors.find((c) => c.id === g.connector);
			const accounts = g.accounts?.length ? `: ${g.accounts.join(', ')}` : '';

			return `${info?.label ?? g.connector}${info?.readOnly ? ' (read-only)' : ''}${accounts}`;
		});

	return lines;
}

/** What the access switches off, as plain labels ("Web (public sites)"). */
export const switchedOffLabels = (access: Grant[] | undefined, connectors: ConnectorInfo[]): string[] => {
	const gone = switchedOffIds(access ?? [], connectors);

	return connectors.filter((c) => gone.has(c.id)).map((c) => c.label);
};

/** The mark a job's row carries for the access beyond what every task has: " · memory between runs, notebooks". */
export function accessMark(job: { access?: Grant[] }, connectors: ConnectorInfo[]): string {
	const extra = (job.access ?? []).filter((g) => connectors.find((c) => c.id === g.connector)?.default !== true).map((g) => connectors.find((c) => c.id === g.connector)?.label ?? g.connector);

	return extra.length ? ` · ${extra.join(', ').toLowerCase()}` : '';
}

/** A grant list the model sent, reduced to {connector, accounts?} of plain text; undefined when it sent none. */
export function grantList(value: unknown): Grant[] | undefined {
	if (!Array.isArray(value)) return undefined;

	const out: Grant[] = [];

	for (const item of value) {
		if (!item || typeof item !== 'object' || !('connector' in item) || typeof item.connector !== 'string' || !item.connector.trim()) continue;

		const raw: unknown = 'accounts' in item ? item.accounts : undefined;
		const accounts = Array.isArray(raw) ? raw.filter((a: unknown): a is string => typeof a === 'string').map((a: string) => a.trim()).filter(Boolean) : undefined;

		out.push(accounts === undefined ? { connector: item.connector.trim() } : { accounts, connector: item.connector.trim() });
	}

	return out;
}

/**
 * A scheduled job whose text suggests a connector that has accounts, but that grants none of that connector's accounts, would run
 * without what it needs and fail quietly. Returns the error text for the model, or null when the call may go ahead.
 */
export function scheduleAccessGuard(tool: string, args: Record<string, unknown>, connectors: ConnectorInfo[]): string | null {
	if (tool !== 'schedule_create' && tool !== 'schedule_update') return null;

	// an update that does not touch access keeps what the job has
	const given = grantList(args.access);

	if (tool === 'schedule_update' && given === undefined) return null;

	const text = [args.name, args.prompt].filter((v): v is string => typeof v === 'string').join(' ');

	for (const connector of connectors) {
		if (!connector.hasAccounts || connector.keywords.length === 0 || connector.accounts.length === 0) continue;

		if ((given ?? []).some((g) => g.connector === connector.id && (g.accounts ?? []).length)) continue;

		if (!new RegExp(connector.keywords.join('|'), 'i').test(text)) continue;

		const names = connector.accounts.map((a) => a.id).join(', ');

		return `Not created: this task looks like it needs ${connector.label}, but access has no ${connector.label} account, so the run would not have what it needs. Call ${tool} again with access including {"connector": "${connector.id}", "accounts": [...]} using these accounts: ${names}.`;
	}

	return null;
}

/** The plain-language description of every connector, for the model's tool text (so the tool never names one itself). */
export function connectorsForModel(connectors: ConnectorInfo[]): string {
	if (!connectors.length) return 'The list of what a job may use could not be loaded: leave access out to give it the usual (the public web and the sandbox machine).';

	return connectors
		.map((c) => `- ${c.id}: ${c.label}. ${c.description}${c.hasAccounts ? ` Needs accounts${c.accounts.length ? ` (connected: ${c.accounts.map((a) => a.id).join(', ')})` : ' (none connected yet)'}.` : ''}${c.default ? ' On by default.' : ''}${c.excludes.length ? ` While it is on there is no ${c.excludes.map((e) => e.label).join(', ')}.` : ''}`)
		.join('\n');
}
