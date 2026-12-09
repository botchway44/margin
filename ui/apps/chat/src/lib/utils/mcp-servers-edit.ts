/**
 * Turning an MCP server on or off, or removing it, from the Connectors page. Works on the saved list itself (the `mcpServers` setting, a JSON
 * list), keeps every other field of every server as it was (its key, its name, anything a newer version added), and never rewrites a list it
 * cannot read. It does not go through the chat's own server list, which is empty while the assistant mode is off: removing a server through
 * that would save an empty list.
 */

function readList(raw: unknown): Record<string, unknown>[] | null {
	let parsed: unknown = raw;

	if (typeof raw === 'string') {
		if (!raw.trim()) return [];

		try {
			parsed = JSON.parse(raw);
		} catch {
			return null;
		}
	}

	if (!Array.isArray(parsed)) return raw === undefined || raw === null ? [] : null;

	const out: Record<string, unknown>[] = [];

	for (const item of parsed) {
		if (typeof item !== 'object' || item === null || Array.isArray(item)) return null;

		out.push(Object.fromEntries(Object.entries(item)));
	}

	return out;
}

/** The new saved text with server `id` switched on or off; null when the list cannot be read or the server is not in it. */
export function setServerEnabled(raw: unknown, id: string, enabled: boolean): string | null {
	const list = readList(raw);

	if (list === null || !list.some((s) => s.id === id)) return null;

	return JSON.stringify(list.map((s) => (s.id === id ? { ...s, enabled } : s)));
}

/** The new saved text without server `id`; null when the list cannot be read or the server is not in it. */
export function removeServerEntry(raw: unknown, id: string): string | null {
	const list = readList(raw);

	if (list === null || !list.some((s) => s.id === id)) return null;

	return JSON.stringify(list.filter((s) => s.id !== id));
}
