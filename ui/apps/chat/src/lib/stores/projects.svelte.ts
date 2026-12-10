/**
 * projectsStore - the visible projects (workspaces with a name, a folder or two chats), kept for the sidebar, Home and the chat menu.
 *
 * The chat store decides what a project is (workspace_ops.py); this only holds its list. A chat's own implicit workspace is not in it, so
 * `of(conversation)` is the one question "is this chat in a project?". Pages that change projects call `refresh()` after the change.
 */
import { PINNED_PROJECTS_KEY } from '#lib/constants/projects.constants.ts';
import { appStorage } from '#lib/services/app-storage.ts';
import { describeError } from '#lib/services/store-error.ts';
import { listProjects, type ProjectRow } from '#lib/services/workspaces.service.ts';
import { parsePinned, togglePinned } from '#lib/utils/pinned-projects.ts';
import { browser } from '$app/env';

class ProjectsStore {
	/** Why the last read failed (words for a person), or null when it worked. The list stays as it was. */
	error = $state<string | null>(null);

	/** The list was read at least once (a sidebar shows nothing, not "none", before that). */
	isInitialized = $state(false);

	/** The chat whose "Make this a project" dialog is open (the dialog is mounted once, in the sidebar). */
	makingFor = $state<string | null>(null);

	/** The chat whose "Move to project" picker is open (mounted once, in the sidebar). */
	movingFor = $state<string | null>(null);

	/** The ids the person pinned to the sidebar (the Projects page lists every project; the sidebar only these). */
	pinnedIds = $state<string[]>(parsePinned(appStorage.getItem(PINNED_PROJECTS_KEY)));

	/** Newest activity first. */
	projects = $state<ProjectRow[]>([]);

	/** The pinned projects, in the list's order (newest activity first); a pinned id that is no longer a project is skipped. */
	pinned = $derived(this.projects.filter((project) => this.pinnedIds.includes(project.id)));

	private byId = $derived(new Map(this.projects.map((project) => [project.id, project])));

	private inflight: Promise<void> | null = null;

	private queued: Promise<void> | null = null;

	get(id: string): ProjectRow | undefined {
		return this.byId.get(id);
	}

	isPinned(id: string): boolean {
		return this.pinnedIds.includes(id);
	}

	/** The project a chat is in, or undefined when its workspace is only its own. */
	of(conversation: { workspaceId?: string }): ProjectRow | undefined {
		return conversation.workspaceId ? this.byId.get(conversation.workspaceId) : undefined;
	}

	/**
	 * Read the list again. A failure leaves the list as it was and is kept in `error` for the callers that must say so. A call that comes while a
	 * read is on its way waits for it and reads once more: that read began before this change and may hold the old list.
	 */
	refresh(): Promise<void> {
		if (!browser) return Promise.resolve();

		if (this.inflight) {
			this.queued ??= this.inflight.then(() => {
				this.queued = null;

				return this.start();
			});

			return this.queued;
		}

		return this.start();
	}

	/** Pin the project to the sidebar, or take it off again. */
	togglePin(id: string): void {
		this.pinnedIds = togglePinned(this.pinnedIds, id);
		appStorage.setItem(PINNED_PROJECTS_KEY, JSON.stringify(this.pinnedIds));
	}

	private start(): Promise<void> {
		const run: Promise<void> = listProjects()
			.then((list) => {
				this.projects = list;
				this.isInitialized = true;
				this.error = null;
			})
			.catch((failure) => {
				this.error = describeError(failure);
			})
			.finally(() => {
				if (this.inflight === run) this.inflight = null;
			});

		this.inflight = run;

		return run;
	}
}

export const projectsStore = new ProjectsStore();
