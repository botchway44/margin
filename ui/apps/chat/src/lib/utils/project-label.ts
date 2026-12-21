/** The one short line under a project's name: "4 chats · 2 folders" (a zero is left out; nothing at all says "No chats yet"). */
export function projectLine(chats: number, folders: number): string {
	const parts: string[] = [];

	if (chats > 0) parts.push(`${chats} ${chats === 1 ? 'chat' : 'chats'}`);

	if (folders > 0) parts.push(`${folders} ${folders === 1 ? 'folder' : 'folders'}`);

	return parts.length ? parts.join(' · ') : 'No chats yet';
}

/** The initial a project's tile shows: its first letter or digit, upper case. */
export function projectInitial(name: string): string {
	const first = Array.from(name.trim()).find((ch) => /[\p{L}\p{N}]/u.test(ch));

	return first ? first.toUpperCase() : '·';
}

/**
 * What deleting a project does, in words that are exactly true (the store: workspace_ops.py `delete`): the chats stay as separate chats with
 * everything in them, the project's own notes go to Margin's trash folder (Margin does not empty it), and attached folders are never touched.
 */
export function deleteWords(chats: number, folders: number): string {
	const keeps =
		chats === 0
			? 'It has no chats.'
			: `Its ${chats === 1 ? 'chat stays' : `${chats} chats stay`} as ${chats === 1 ? 'a separate chat' : 'separate chats'}, with ${chats === 1 ? 'its' : 'their'} messages, files and notes.`;
	const goes = 'The project itself goes: its notes, its list of folders and its history move to Margin’s trash folder, which Margin does not empty.';
	const safe = folders === 0 ? '' : ` Your ${folders === 1 ? 'folder' : `${folders} folders`} on this Mac ${folders === 1 ? 'is' : 'are'} not touched.`;

	const tasks = ' Any scheduled tasks it holds keep running and move to your own tasks.';

	return `${keeps} ${goes}${tasks}${safe}`;
}

/** "5 min ago", "3 h ago", "2 days ago": when something last changed, as a person says it (milliseconds in). */
export function agoText(ms: number, now = Date.now()): string {
	if (!ms) return 'no activity yet';

	const seconds = Math.max(0, Math.round((now - ms) / 1000));

	if (seconds < 90) return 'just now';

	return `${seconds < 5400 ? `${Math.round(seconds / 60)} min` : seconds < 129600 ? `${Math.round(seconds / 3600)} h` : `${Math.round(seconds / 86400)} days`} ago`;
}

/** A folder's level in words: what happens when a chat in the project wants to use it. */
export function accessWords(access: 'ask' | 'always'): string {
	return access === 'always' ? 'Always allowed' : 'Asks each time';
}

/** The last part of a folder's path, as the store names it in the list (the store keeps its own copy of this rule: workspaces.py `folder_label`). */
export function folderLabelOf(path: string): string {
	const parts = path.split('/').filter(Boolean);

	return parts.length ? parts[parts.length - 1] : path;
}

/** What attaching a folder says it does: it is a working folder of the project and gives no access by itself. */
export function attachWords(also: string[], project = true, later = 'from this list'): string {
	const base = `${project ? 'Every chat in this project' : 'This chat'} can work in this folder. Margin asks before it reads or changes anything in it; you can let it work without asking later, ${later}.`;

	return also.length ? `${base} It is also attached to ${also.join(', ')}.` : base;
}

/** What removing a folder says it does: the permission goes with it, the folder stays. */
export function removeWords(project = true): string {
	return `${project ? 'Chats in this project' : 'This chat'} can no longer use this folder, and any permission you gave for it is removed. The folder and its files stay on your Mac.`;
}

/** What a person is told after a chat moved (the toast): where it is now, and, only when true, that its working folder was reset. */
export function movedWords(project: string | null, cwdReset: boolean): string {
	const where = project ? `Moved to ${project}.` : 'Taken out of its project.';

	return cwdReset ? `${where} The folder it was working in is not attached there, so it now works in its own folder.` : where;
}

/** A chat the person can move between projects: it has a workspace and is not a task's chat or a scheduled run (the store applies the same rule, workspace_ops.py is_plain_chat). */
export function isMovableChat(chat: { id: string; workspaceId?: string; scheduledRun?: unknown; taskId?: string }): boolean {
	return Boolean(chat.workspaceId) && !chat.scheduledRun && !chat.taskId && !chat.id.startsWith('task-') && !chat.id.startsWith('sched-');
}
