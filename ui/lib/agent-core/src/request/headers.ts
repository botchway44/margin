/* The headers of a call to the model server. The app reads the key from its settings, the CLI from its flags. */

/** The Bearer header when a key is set (blank or spaces only mean none), else nothing. */
export function authHeaders(apiKey: string | null | undefined): Record<string, string> {
	const key = apiKey?.trim();

	return key ? { Authorization: `Bearer ${key}` } : {};
}

/** The headers of a JSON call, with the Bearer header when a key is set. */
export function jsonHeaders(apiKey: string | null | undefined): Record<string, string> {
	return {
		'Content-Type': 'application/json',
		...authHeaders(apiKey)
	};
}
