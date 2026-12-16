/**
 * The note the app writes when the hidden browser says a page is a login wall (browser/login_wall.js, browser/wall_probe.py).
 * The browser sends only a fixed word, `wall: { why }`. Anything else is dropped, so a page cannot write the note: its words never reach it.
 * The note is the FIRST line of the result, before the fence that marks a page's text as a stranger's.
 */
export const WALL_REASONS = ['status', 'redirect', 'captcha', 'password'] as const;

export type WallReason = (typeof WALL_REASONS)[number];

const WHAT: Record<WallReason, string> = {
	captcha: 'This page shows a robot check (CAPTCHA).',
	password: 'This page needs a login (a sign-in form and little else).',
	redirect: 'This page needs a login (it sent you to a sign-in page).',
	status: 'This page needs a login (the site answered 401/403).'
};
const ENDING = 'The background browser is signed out. Tell the person, or if they want you to use their browser, open it with where="app".';

export function isWallReason(value: object | string | null | undefined): value is WallReason {
	return typeof value === 'string' && WALL_REASONS.some((reason) => reason === value);
}

/** The reason out of a reply's `wall`, or null when it is missing or not one of the four fixed words. */
export function wallReason(wall: { why?: string } | null | undefined): WallReason | null {
	return wall && isWallReason(wall.why) ? wall.why : null;
}

/** The line to put first in a result from the hidden browser, or '' when the page is not a login wall. */
export function loginWallHint(wall: { why?: string } | null | undefined): string {
	const why = wallReason(wall);

	return why ? `[Margin] ${WHAT[why]} ${ENDING}` : '';
}
