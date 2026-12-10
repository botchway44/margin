/**
 * Whether the folders the person opened are still there. The answer comes from the chat store (nothing is kept in the
 * browser): the folder the desktop menu opened is read from `/api/workspace/remembered`, a chat's folder is looked up with `/api/folders/status`.
 *
 * Only problems are kept. A folder that is fine leaves no trace, so a problem that is fixed (the folder came back, or the
 * person chose another) disappears on the next look.
 */
import { type FolderStatus, folderStatuses, workspaceState } from '#lib/services/folder-guard.ts';
import { SvelteMap } from 'svelte/reactivity';

export interface FolderProblem {
	folder: string;
	status: Exclude<FolderStatus, 'ok' | 'none'>;
}

function problemOf(folder: string, status: FolderStatus | undefined): FolderProblem | null {
	return status === 'missing' || status === 'notfolder' || status === 'unreadable'
		? { folder, status }
		: null;
}

class FolderState {
	/** The folder opened for the app that went away, null when fine. */
	workspace = $state<FolderProblem | null>(null);
	private chats = new SvelteMap<string, FolderProblem>();
	/** The one the person closed the message for, until the app starts again. */
	private dismissed = $state<string | null>(null);

	/** The problem to tell the person about now (null: nothing, or they already closed it). */
	get workspaceToShow(): FolderProblem | null {
		return this.workspace && this.workspace.folder !== this.dismissed ? this.workspace : null;
	}

	chatProblem(convId: string | undefined): FolderProblem | null {
		return convId ? (this.chats.get(convId) ?? null) : null;
	}

	dismissWorkspace(): void {
		this.dismissed = this.workspace?.folder ?? null;
	}

	/** Look at the folder a chat works in. A chat with no folder of its own choosing has nothing to look at. */
	async refreshChat(convId: string, folder: string | null | undefined): Promise<void> {
		if (!folder) {
			this.chats.delete(convId);

			return;
		}

		const statuses = await folderStatuses([folder]);
		const problem = problemOf(folder, statuses[folder]);

		if (problem) this.chats.set(convId, problem);
		else if (folder in statuses) this.chats.delete(convId);
	}

	async refreshWorkspace(): Promise<void> {
		const state = await workspaceState();

		if (!state) return;

		this.workspace = state.saved ? problemOf(state.saved, state.status) : null;
	}
}

export const folderState = new FolderState();
