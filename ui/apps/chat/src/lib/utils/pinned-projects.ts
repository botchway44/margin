/**
 * Which projects the person pinned to the sidebar. Kept as a JSON list of project ids in the app's settings; these two pure helpers read it
 * safely (anything that is not a list of text is nothing pinned) and flip one id, so the sidebar and the project page agree.
 */

/** The ids in a stored value; a missing, broken or odd value gives an empty list. */
export function parsePinned(raw: string | null): string[] {
	if (!raw) return [];

	try {
		const parsed: unknown = JSON.parse(raw);

		return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
	} catch {
		return [];
	}
}

/** The list with `id` added at the end, or removed when it was there. */
export function togglePinned(pinned: string[], id: string): string[] {
	return pinned.includes(id) ? pinned.filter((p) => p !== id) : [...pinned, id];
}
