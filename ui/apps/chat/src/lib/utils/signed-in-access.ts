/**
 * The signed-in browser (the browser pane of the desktop app, where the person is signed in to their sites) has the SAME three settings as every
 * connector's tools: Blocked, Needs approval, Always allow (utils/connector-permissions.ts), kept by the chat store under one source id. It is one
 * setting for the whole signed-in browser (never per site): the card and the sign-ins page both say so. A call uses it when it opens a page with
 * where="app" or works on an app-N tab. Pure: no store, no network. A setting is a ceiling for scheduled jobs and never a grant (the store enforces that).
 */
import { parseTab } from '#lib/utils/browser-tool.ts';
import type { PermissionSetting } from '#lib/utils/connector-permissions.ts';

export const SIGNED_IN_SOURCE = 'signed_in_browser';
/** where the setting lives, in words */
export const SIGNED_IN_SETTING_PLACE = 'Browser sign-ins';

export interface SignedInUse {
	/** the call clicks, types or otherwise changes the page (false: it only reads) */
	act: boolean;
	/** the site, or '' when it cannot be told */
	host: string;
}

/** What only reads a page. Everything else (click, type, eval, scroll, close...) acts as the person. */
const READS: readonly string[] = ['browser_snapshot', 'browser_screenshot'];

export function hostOf(url: string): string {
	try {
		return new URL(/^[a-z][a-z0-9+.-]*:/i.test(url.trim()) ? url.trim() : `https://${url.trim()}`).hostname;
	} catch {
		return '';
	}
}

/**
 * Does this call use the signed-in browser? `tabUrl` is the address the app-N tab shows now (the caller looks it up; '' when unknown).
 * Null: no, it is the background browser or not a browser tool.
 */
export function signedInUse(toolName: string, args: Record<string, unknown>, tabUrl = ''): SignedInUse | null {
	if (toolName === 'browser_open') {
		return args.where === 'app' ? { act: false, host: hostOf(typeof args.url === 'string' ? args.url : '') } : null;
	}

	const tab = parseTab(args.tab);

	if (!tab || tab.where !== 'app' || !toolName.startsWith('browser_')) return null;

	return { act: !READS.includes(toolName), host: hostOf(tabUrl) };
}

/** The ONE short line of the card: what it can do, as you, and on which site. Detail comes only after the choice. */
export function signedInLine(use: SignedInUse): string {
	if (use.act) return use.host ? `Click and type on ${use.host} as you, where you are signed in.` : 'Click and type as you on sites you are signed in to.';

	return use.host ? `Read ${use.host}, where you are signed in, as you.` : 'Read pages as you on sites you are signed in to.';
}

export type SignedInDecision = { action: 'run' } | { action: 'ask' } | { action: 'refuse'; message: string };

export const SIGNED_IN_BLOCKED = `The signed-in browser is blocked in ${SIGNED_IN_SETTING_PLACE}, so it was not used and nothing in it was read. Tell the person it is blocked and that they can change it in ${SIGNED_IN_SETTING_PLACE}. Do not try again.`;
export const SIGNED_IN_REJECTED = 'The person rejected the use of their signed-in browser, so it was not used and nothing in it was read. Do not try to use it again in this task; say so and carry on without it, or finish.';

export function decideSignedIn(setting: PermissionSetting): SignedInDecision {
	if (setting === 'blocked') return { action: 'refuse', message: SIGNED_IN_BLOCKED };

	return setting === 'ask' ? { action: 'ask' } : { action: 'run' };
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
	const what = use.act ? 'acting as you' : 'reading';
	const where = use.host ? ` on ${use.host}` : '';

	return `[Signed-in browser, ${how === 'once' ? 'allowed once' : how === 'always' ? 'always allowed (now saved)' : 'always allowed in your settings'}: ${what}${where}.]`;
}
