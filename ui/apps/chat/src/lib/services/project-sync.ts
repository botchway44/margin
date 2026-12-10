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

export async function syncAfterProjectChange(convIds?: string[]): Promise<void> {
	await Promise.all([conversationsStore.loadConversations().catch(() => undefined), projectsStore.refresh()]);

	const open = conversationsStore.activeConversation;

	if (!open || (convIds && !convIds.includes(open.id))) return;

	const fresh = await DatabaseService.getConversation(open.id).catch(() => undefined);

	if (fresh) conversationsStore.applyConversationUpdate(open.id, { cwd: fresh.cwd, workspaceId: fresh.workspaceId });

	forgetChatFolder(open.id);
	await refreshChatMemory(open.id).catch(() => undefined);
}
