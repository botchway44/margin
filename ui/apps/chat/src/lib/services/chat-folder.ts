/**
 * A folder of its own for every chat (`work/` in the chat's own folder, which the store places inside the chat's workspace: ~/.margin/workspaces/<ws>/chats/<chat id>/work; an older chat keeps its chat folder), made by the chat store.
 *
 * A chat with no folder chosen used to run its file tools in whatever folder llama-server was started from,
 * which for this app is the program's own source. Now it works in its own folder instead. A folder chosen on
 * purpose (the folder picker, /cwd, the desktop app's Open Folder) always wins.
 */
import { STORE_URL } from './remote-db';

const known = new Map<string, string>();

/** A chat moved to another project: its folder is somewhere else now, so the remembered path is dropped. */
export function forgetChatFolder(convId: string): void {
	known.delete(convId);
}

/** The chat's own folder, or null if the store cannot make one (then the old behaviour stays). `fresh` asks the store to make it again (it was deleted). */
export async function chatFolderFor(convId: string, fresh = false): Promise<string | null> {
	const cached = fresh ? undefined : known.get(convId);

	if (cached) return cached;

	try {
		const response = await fetch(`${STORE_URL}/api/chatfolder`, {
			body: JSON.stringify({ convId }),
			headers: { 'content-type': 'application/json' },
			method: 'POST'
		});

		if (!response.ok) return null;

		const body = (await response.json()) as { path?: string };

		if (typeof body.path !== 'string') return null;

		known.set(convId, body.path);

		return body.path;
	} catch {
		return null;
	}
}
