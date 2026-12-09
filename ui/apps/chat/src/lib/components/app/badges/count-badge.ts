/** The most a count badge shows; anything higher reads "99+" so the badge never grows wide. */
export const COUNT_BADGE_MAX = 99;

/** The text inside a count badge: the number, or "99+" past the cap. */
export function formatCount(count: number): string {
	return count > COUNT_BADGE_MAX ? `${COUNT_BADGE_MAX}+` : String(Math.max(0, Math.trunc(count)));
}
