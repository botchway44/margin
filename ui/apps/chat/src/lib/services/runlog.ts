/**
 * Reports what the app is doing to the chat store's run log (see store/src/chatstore/runlog.py and
 * ./logs.sh). Fire and forget: a log that cannot be written never affects the chat.
 *
 * Metadata only: ids, sizes, roles, error messages from the server. Never the text of a chat.
 */
import { STORE_URL } from './remote-db';

export function logEvent(kind: string, convId: string | null | undefined, data: object): void {
	try {
		void fetch(`${STORE_URL}/api/log`, {
			body: JSON.stringify({ convId: convId ?? null, data, kind }),
			headers: { 'content-type': 'application/json' },
			keepalive: true,
			method: 'POST'
		}).catch(() => {});
	} catch {
		/* never throw from logging */
	}
}

/** The last few messages of a request as short labels: roles, and what they carry. No text. */
export function describeTail(
	messages: Array<{ role?: string; content?: unknown; tool_calls?: unknown[] }> | undefined,
	count = 8
): string[] {
	return (messages ?? []).slice(-count).map((m) => {
		const flags: string[] = [];
		const empty =
			m.content === undefined ||
			m.content === null ||
			(typeof m.content === 'string' && !m.content.trim());

		if (m.tool_calls?.length) flags.push(`tool_calls:${m.tool_calls.length}`);

		if (empty) flags.push('empty');

		return flags.length ? `${m.role}(${flags.join(',')})` : String(m.role);
	});
}
