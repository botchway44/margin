/**
 * After a chat changed project, a project was deleted, or a folder was taken off: what the page holds about the OPEN chat is out of date (its workspace, its
 * working folder, the path remembered for its own folder, the notes held for its prompt). This is the one place that brings them up to date, at once, and
 * refreshes the lists (the sidebar, the chat menus, Projects).
 *
 * `convIds` are the chats that changed; leave it out when any chat may have (a project was deleted). Only the open chat needs reading again.
 */
import { forgetChatFolder } from '#lib/services/chat-folder.ts';
import { DatabaseService } from '#lib/services/database.service.ts';
import { refreshChatMemory } from '#lib/services/learning-memory.ts';
import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
import { projectsStore } from '#lib/stores/projects.svelte.ts';
import { toast } from 'svelte-sonner';

export const STALE_AFTER_CHANGE = 'The change was saved, but Margin could not read this chat again, so it may still show its old working folder. Reload the page to be sure.';

/** Run it; one more try when it fails (a store that was busy a moment ago). Returns whether it worked. */
async function twice(work: () => Promise<unknown>): Promise<boolean> {
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			await work();

			return true;
		} catch (failure) {
			console.warn('project sync step failed', failure);
		}
	}

	return false;
}

/** Returns the words shown to the person when something could not be brought up to date, or null. The same words are shown as an error toast. */
export async function syncAfterProjectChange(convIds?: string[]): Promise<string | null> {
	const [listed] = await Promise.all([twice(() => conversationsStore.loadConversations()), projectsStore.refresh()]);

	let problem: string | null = listed && !projectsStore.error ? null : (projectsStore.error ?? 'The chat list could not be read again. Reload the page to be sure it is up to date.');

	const open = conversationsStore.activeConversation;

	if (open && (!convIds || convIds.includes(open.id))) {
		let fresh: Awaited<ReturnType<typeof DatabaseService.getConversation>> | undefined;

		const read = await twice(async () => {
			fresh = await DatabaseService.getConversation(open.id);
		});

		if (read && fresh) conversationsStore.applyConversationUpdate(open.id, { cwd: fresh.cwd, workspaceId: fresh.workspaceId });
		else problem = STALE_AFTER_CHANGE;

		forgetChatFolder(open.id);

		if (!(await twice(() => refreshChatMemory(open.id)))) problem ??= 'The notes for this chat could not be read again. Reload the page to be sure.';
	}

	if (problem) toast.error(problem);

	return problem;
}
