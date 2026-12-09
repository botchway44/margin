/**
 * The signed-in browser (the browser pane of the desktop app, where the person is signed in to their sites) has the SAME three settings as every
 * connector's tools: Blocked, Needs approval, Always allow (utils/connector-permissions.ts), kept by the chat store under one source id. It is one
 * level for the whole signed-in browser (never per site): reading is one level, acting another; the card and the sign-ins page say which. A call uses it when it opens a page with
 * where="app" or works on an app-N tab. Pure: no store, no network. A setting is a ceiling for scheduled jobs and never a grant (the store enforces that).
 */
import { parseTab } from '#lib/utils/browser-tool.ts';
import type { PermissionSetting } from '#lib/utils/connector-permissions.ts';

export const SIGNED_IN_SOURCE = 'signed_in_browser';
/** where the setting lives, in words */
export const SIGNED_IN_SETTING_PLACE = 'Browser sign-ins';

/**
 * What a call does as the person, from least to most:
 *   read  looks at a page (snapshot, screenshot)
 *   open  opens an address as them: a signed-in GET can sign them out or confirm something with one click, so it is NOT a read
 *   act   clicks, types, chooses, presses, scrolls, goes back, closes
 *   code  runs JavaScript in the signed-in page: it can read and send anything they can, so it has its own line and no "Always allow" covers it
 */
export type SignedInKind = 'read' | 'open' | 'act' | 'code';

export interface SignedInUse {
	kind: SignedInKind;
	/** the site, or '' when it cannot be told */
	host: string;
}

const READS: readonly string[] = ['browser_snapshot', 'browser_screenshot'];

/** The store's two groups: reading is its own level; opening, acting and running code are all "changes". */
export const groupOfKind = (kind: SignedInKind): 'reads' | 'changes' => (kind === 'read' ? 'reads' : 'changes');

export function hostOf(url: string): string {
	try {
		return new URL(/^[a-z][a-z0-9+.-]*:/i.test(url.trim()) ? url.trim() : `https://${url.trim()}`).hostname;
	} catch {
		return '';
	}
}

/** The call's arguments as an object, or null when they are not one (unreadable text, JSON null, a list): such a call is refused, never run. */
export function argsOfCall(raw: string | Record<string, unknown>): Record<string, unknown> | null {
	if (typeof raw === 'object') return raw !== null && !Array.isArray(raw) ? raw : null;

	if (raw.trim() === '') return {};

	try {
		const parsed: unknown = JSON.parse(raw);

		return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
	} catch {
		return null;
	}
}

export const UNREADABLE_ARGS = 'The arguments of that browser call could not be read, so nothing was done. Call it again with the arguments written as a JSON object.';

/**
 * Does this call use the signed-in browser? `tabUrl` is the address the app-N tab shows now (the caller looks it up; '' when unknown).
 * Null: no, it is the background browser or not a browser tool. Missing or non-object arguments count as none.
 */
export function signedInUse(toolName: string, args: Record<string, unknown> | null | undefined, tabUrl = ''): SignedInUse | null {
	const given = args ?? {};

	if (toolName === 'browser_open') {
		return given.where === 'app' ? { host: hostOf(typeof given.url === 'string' ? given.url : ''), kind: 'open' } : null;
	}

	const tab = parseTab(given.tab);

	if (!tab || tab.where !== 'app' || !toolName.startsWith('browser_')) return null;

	return { host: hostOf(tabUrl), kind: toolName === 'browser_eval' ? 'code' : READS.includes(toolName) ? 'read' : 'act' };
}

/** The ONE short line of the card: what it can do, as you, and on which site. Detail comes only after the choice. */
export function signedInLine(use: SignedInUse): string {
	const site = use.host;

	switch (use.kind) {
		case 'code':
			return site ? `Run code on ${site} as you; it can read and send anything you can.` : 'Run code as you on a site you are signed in to; it can read and send anything you can.';
		case 'act':
			return site ? `Click and type on ${site} as you, where you are signed in.` : 'Click and type as you on sites you are signed in to.';
		case 'open':
			return site ? `Open ${site} as you, where you are signed in.` : 'Open a page as you, where you are signed in.';
		default:
			return site ? `Read ${site}, where you are signed in, as you.` : 'Read pages as you on sites you are signed in to.';
	}
}

/** What "Always allow" on this card says it covers, or null: running code is always asked (no button). */
export function alwaysLabel(kind: SignedInKind): string | null {
	return kind === 'read' ? 'Always allow reading on all sites' : kind === 'code' ? null : 'Always allow acting as you on all sites';
}

/** What "Always allow" saves: reading only for a read card; opening and acting also allow reading (acting includes it). Never more. */
export function alwaysChange(kind: SignedInKind): { reads?: 'allow'; changes?: 'allow' } | null {
	return kind === 'read' ? { reads: 'allow' } : kind === 'code' ? null : { changes: 'allow', reads: 'allow' };
}

export type SignedInDecision = { action: 'run' } | { action: 'ask' } | { action: 'refuse'; message: string };

export const SIGNED_IN_BLOCKED = `The signed-in browser is blocked in ${SIGNED_IN_SETTING_PLACE}, so it was not used and nothing in it was read. Tell the person it is blocked and that they can change it in ${SIGNED_IN_SETTING_PLACE}. Do not try again.`;
export const SIGNED_IN_REJECTED = 'The person rejected the use of their signed-in browser, so it was not used and nothing in it was read. Do not try to use it again in this task; say so and carry on without it, or finish.';

/** Running code is asked every time, whatever the setting says: no level below "run code" covers it. Blocked still refuses it. */
export function decideSignedIn(setting: PermissionSetting, kind: SignedInKind = 'act'): SignedInDecision {
	if (setting === 'blocked') return { action: 'refuse', message: SIGNED_IN_BLOCKED };

	return setting === 'ask' || kind === 'code' ? { action: 'ask' } : { action: 'run' };
}

export interface TabRow {
	tab: number;
	title: string;
	url: string;
}

/**
 * The person's own pages are listed to the model only when the setting is Always allow. Otherwise it gets none and a count (so it can ask for a
 * page with browser_open, which asks the person). Listing is never a way around Blocked or Needs approval.
 */
export function visibleTabs(tabs: readonly TabRow[], setting: PermissionSetting): { tabs: TabRow[]; hidden: number } {
	return setting === 'allow' ? { hidden: 0, tabs: [...tabs] } : { hidden: tabs.length, tabs: [] };
}

/** A line at the start of the tool result, so the chat (and the model) shows what was approved. */
export function approvedNote(how: 'once' | 'always' | 'setting', use: SignedInUse): string {
	const what = use.kind === 'read' ? 'reading' : use.kind === 'open' ? 'opening a page as you' : use.kind === 'code' ? 'running code as you' : 'acting as you';
	const where = use.host ? ` on ${use.host}` : '';

	return `[Signed-in browser, ${how === 'once' ? 'allowed once' : how === 'always' ? 'always allowed (now saved)' : 'always allowed in your settings'}: ${what}${where}.]`;
}
