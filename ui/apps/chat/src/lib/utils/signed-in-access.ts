/**
 * The signed-in browser (the browser pane of the desktop app, where the person is signed in to their sites) has the SAME three settings as every
 * connector's tools: Blocked, Needs approval, Always allow (utils/connector-permissions.ts), kept by the chat store under one source id. It is one
 * level for the whole signed-in browser (never per site): reading is one level, acting another, running code a third; the card and the sign-ins page say which. A call uses it when it opens a page with
 * where="app" or works on an app-N tab. Pure: no store, no network. A setting is a ceiling for scheduled jobs and never a grant (the store enforces that).
 */
import { parseTab } from '#lib/utils/browser-tool.ts';
import type { PermissionSetting } from '#lib/utils/connector-permissions.ts';

export const SIGNED_IN_SOURCE = 'signed_in_browser';
/** where the setting lives, in words */
export const SIGNED_IN_SETTING_PLACE = 'Browser sign-ins';
/** the one tool that runs code in the person's page: its level is a tool entry in the store (store/src/chatstore/connectors/signed_in.py, permission_own) */
export const CODE_TOOL = 'browser_eval';
/** the tool that sends a file of the chat's folder to a page: its level is a tool entry too (permission_own), and the "everything" switch lets it run without asking */
export const UPLOAD_TOOL = 'browser_upload';

/** What the person is told before running code as them is turned on, in the card and in Assistant access. One shared text. */
export const CODE_CONFIRM_TITLE = 'Let the assistant run code as you?';
export const CODE_CONFIRM_BODY = 'This lets the assistant run its own code on any site where you are signed in, without asking. That code can read and send anything you can: messages, posts, purchases.';
export const CODE_CONFIRM_QUESTION = 'Turn it on?';

/**
 * What a call does as the person, from least to most:
 *   read  looks at a page (snapshot, screenshot)
 *   open  opens an address as them: a signed-in GET can sign them out or confirm something with one click, so it is NOT a read
 *   act   clicks, types, chooses, presses, scrolls, goes back, forward, reloads, hovers, closes
 *   upload sends a file of the chat's folder to a page (browser_upload): a local file leaves the computer, so it has its OWN level (like code); the "everything" switch covers it
 *   code  runs JavaScript in the signed-in page: it can read and send anything they can, so it has its own line and its OWN level (Running code as
 *         you), which Acting as you never covers. Allow once, Allow for this chat (one site), or Always allow (the level)
 */
export type SignedInKind = 'read' | 'open' | 'act' | 'code' | 'upload';

export interface SignedInUse {
	kind: SignedInKind;
	/** the site, or '' when it cannot be told */
	host: string;
	/** an upload: the file the card names (the model's own words for it) */
	file?: string;
	/** set only by services/browser-choice-gate.ts: the card is "Use your signed-in browser?" (a page open that Always allow would run silently) */
	firstUse?: true;
}

/** Calls that only look: they change nothing on a page (bringing a tab to the front, waiting, finding words) */
const READS: readonly string[] = ['browser_snapshot', 'browser_screenshot', 'browser_show', 'browser_wait', 'browser_find'];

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

/** The model's own words for a file, made safe to show on a card: no control, invisible or right-to-left characters (they could hide or reorder what the person reads), at most 120 characters. */
export function cardText(text: string): string {
	// eslint-disable-next-line no-control-regex
	const clean = text.replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '').trim();

	return clean.length > 120 ? `${clean.slice(0, 119)}…` : clean;
}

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

	// going to an address takes the page elsewhere as the person: it is judged like opening that address (the card names the NEW site)
	if (toolName === 'browser_go') return { host: hostOf(typeof given.url === 'string' ? given.url : ''), kind: 'open' };

	if (toolName === UPLOAD_TOOL) return { file: cardText(typeof given.file === 'string' ? given.file : ''), host: hostOf(tabUrl), kind: 'upload' };

	return { host: hostOf(tabUrl), kind: toolName === 'browser_eval' ? 'code' : READS.includes(toolName) ? 'read' : 'act' };
}

/** The ONE short line of the card: what it can do, as you, and on which site. Detail comes only after the choice. */
export function signedInLine(use: SignedInUse): string {
	const site = use.host;

	switch (use.kind) {
		case 'upload': {
			const file = use.file ? `"${use.file}"` : 'a file';

			return site ? `Send ${file} from this chat's folder to ${site}, where you are signed in.` : `Send ${file} from this chat's folder to a page you are signed in to.`;
		}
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

/** What "Always allow" on this card says it covers. */
export function alwaysLabel(kind: SignedInKind): string {
	return kind === 'read' ? 'Always allow reading on all sites' : kind === 'code' ? 'Always allow running code on all sites' : kind === 'upload' ? 'Always allow sending files on all sites' : 'Always allow acting as you on all sites';
}

/** The card's top menu entry, and the label of the one switch in Signed-in sites (one text). */
export const EVERYTHING_LABEL = 'Always allow everything in the signed-in browser';
export const EVERYTHING_SWITCH_LABEL = 'Always allow everything in my signed-in browser (reading, acting, running code): never ask';
/** The one honest line under the switch. */
export const EVERYTHING_SWITCH_LINE = 'The assistant can then read and send anything you can on sites you are signed in to. A level set to Blocked stays blocked.';

/** One plain line on the card: WHY it asked (each kind is a separate permission, so an Always allow for another kind does not cover this one). */
export function signedInWhy(kind: SignedInKind): string {
	switch (kind) {
		case 'code':
			return 'Running code is a separate permission from reading and acting.';
		case 'read':
			return 'Reading is a separate permission from acting and running code.';
		case 'upload':
			return 'Sending a file is a separate permission: the file leaves this computer.';
		default:
			return 'Acting as you is a separate permission from reading and running code.';
	}
}

/** What "Always allow" saves: reading only for a read card; opening and acting also allow reading (acting includes it); running code ONLY its own level. Never more. */
export function alwaysChange(kind: SignedInKind): { groups?: { reads?: 'allow'; changes?: 'allow' }; tools?: Record<string, 'allow'> } {
	return kind === 'read' ? { groups: { reads: 'allow' } } : kind === 'code' ? { tools: { [CODE_TOOL]: 'allow' } } : kind === 'upload' ? { tools: { [UPLOAD_TOOL]: 'allow' } } : { groups: { changes: 'allow', reads: 'allow' } };
}

/** The site as a chat grant keys it: lower case, a leading "www." ignored (the desktop ignores it too). '' stays '' and never matches. */
export const chatGrantKey = (host: string): string => host.trim().toLowerCase().replace(/^www\./, '');

/** The card's "for this chat" option: only for running code, and only when the site is known (a grant is for ONE site). */
export function chatGrantLabel(use: SignedInUse): string | null {
	return use.kind === 'code' && chatGrantKey(use.host) !== '' ? `Allow for this chat: run code on ${use.host}` : null;
}

export type SignedInDecision = { action: 'run'; by: 'setting' | 'chat' } | { action: 'ask' } | { action: 'refuse'; message: string };

export const SIGNED_IN_BLOCKED = `The signed-in browser is blocked in ${SIGNED_IN_SETTING_PLACE}, so it was not used and nothing in it was read. Tell the person it is blocked and that they can change it in ${SIGNED_IN_SETTING_PLACE}. Do not try again.`;
export const SIGNED_IN_REJECTED = 'The person rejected the use of their signed-in browser, so it was not used and nothing in it was read. Do not try to use it again in this task; say so and carry on without it, or finish.';

/**
 * THE ONE CHECK for a call that uses the signed-in browser (the agentic loop calls it for every such call; nothing else lets one run). `setting` is the
 * level of that kind of call, read fresh from the store (for running code: its own level). `grants` are THIS chat's "Allow for this chat" answers, as
 * chatGrantKey sites. In this order: Blocked refuses (no grant beats it); Always allow runs; a grant runs only running code on exactly its
 * site (never reading, opening or clicking, never a site that is unknown); everything else asks.
 */
export function decideSignedIn(setting: PermissionSetting, use: SignedInUse, grants: ReadonlySet<string> = NO_GRANTS): SignedInDecision {
	if (setting === 'blocked') return { action: 'refuse', message: SIGNED_IN_BLOCKED };

	if (setting === 'allow') return { action: 'run', by: 'setting' };

	if (grantCovers(grants, use)) return { action: 'run', by: 'chat' };

	return { action: 'ask' };
}

const NO_GRANTS: ReadonlySet<string> = new Set();

/** Does this chat's grant cover the call: running code, on exactly the granted site. Reading, opening and acting keep their own approval. */
export function grantCovers(grants: ReadonlySet<string>, use: SignedInUse): boolean {
	const site = chatGrantKey(use.host);

	return use.kind === 'code' && site !== '' && grants.has(site);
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
export function approvedNote(how: 'once' | 'chat' | 'always' | 'setting', use: SignedInUse): string {
	const what = use.kind === 'read' ? 'reading' : use.kind === 'open' ? 'opening a page as you' : use.kind === 'code' ? 'running code as you' : use.kind === 'upload' ? 'sending a file as you' : 'acting as you';
	const where = use.host ? ` on ${use.host}` : '';

	return `[Signed-in browser, ${how === 'once' ? 'allowed once' : how === 'chat' ? 'allowed for this chat' : how === 'always' ? 'always allowed (now saved)' : 'always allowed in your settings'}: ${what}${where}.]`;
}
