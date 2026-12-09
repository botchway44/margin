/** "Tue 14:02" for a compaction in the last week, "Nov 29" for an older one, "Today 14:02" for today. */
export function compactedWhen(at: number, now: number = Date.now(), locale?: string): string {
	const date = new Date(at);
	const today = new Date(now);
	const time = date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
	const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();

	if (at >= startOfToday) return `Today ${time}`;

	if (at >= startOfToday - 6 * 86_400_000) return `${date.toLocaleDateString(locale, { weekday: 'short' })} ${time}`;

	return date.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
}
