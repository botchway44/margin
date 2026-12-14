/** Says yes once for the same key within `ms` (the shortcut can arrive twice: the page's key handler and the Edit menu item). Pure but for the clock it is given. */
export function createOnce(ms: number, now: () => number = Date.now): (key: string) => boolean {
	let last: { at: number; key: string } | null = null;

	return (key) => {
		const t = now();

		if (last && last.key === key && t - last.at < ms) return false;

		last = { at: t, key };

		return true;
	};
}
