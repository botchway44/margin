import { connectedAgo } from '#lib/utils/google-tool.ts';

/** One site Margin's browser is signed in to (from the desktop app; never carries cookie names or values). */
export interface BrowserLoginSite {
	site: string;
	hosts: number;
	cookies: number;
	/** epoch seconds: the latest cookie time Electron reports (0 when only session cookies) */
	newest: number;
}

/** On the sign-ins page (no connector on it): this site is a full login in Margin's browser, and a Google connector is a different thing (it reads through its own sign-in). */
export const GOOGLE_NOTE = 'fully signed in here, separate from the Google connector';

/** The Browser tab's link to the sign-ins page: its name, with how many sites when there are any. */
export function signedInSitesLabel(count: number): string {
	return count > 0 ? `Signed-in sites (${count})` : 'Signed-in sites';
}

export function isGoogleSite(site: string): boolean {
	return site === 'google.com';
}

export function cookieCount(n: number): string {
	return `${n} ${n === 1 ? 'cookie' : 'cookies'}`;
}

/** The grey line: `3 cookies · last used 2 h ago`. Electron reports no use time, only the newest cookie's time: a future one reads as "signed in until". */
export function loginLine(row: BrowserLoginSite, nowMs: number = Date.now(), withNote = true): string {
	const parts = [cookieCount(row.cookies)];

	if (row.newest > 0) {
		parts.push(row.newest * 1000 <= nowMs ? `last used ${connectedAgo(row.newest, nowMs)}` : `stays signed in until ${new Date(row.newest * 1000).toLocaleDateString([], { dateStyle: 'medium' })}`);
	}
	if (withNote && isGoogleSite(row.site)) parts.push(GOOGLE_NOTE);

	return parts.join(' · ');
}

/** Reads the desktop reply into rows; anything unexpected is an empty list. */
export function parseLogins(reply: Record<string, unknown>): BrowserLoginSite[] {
	const sites = reply.ok === true && Array.isArray(reply.sites) ? reply.sites : [];
	const rows: BrowserLoginSite[] = [];

	for (const s of sites) {
		if (typeof s !== 'object' || s === null) continue;
		const { site, hosts, cookies, newest } = s as Record<string, unknown>;

		if (typeof site === 'string' && typeof hosts === 'number' && typeof cookies === 'number') rows.push({ site, hosts, cookies, newest: typeof newest === 'number' ? newest : 0 });
	}

	return rows;
}
