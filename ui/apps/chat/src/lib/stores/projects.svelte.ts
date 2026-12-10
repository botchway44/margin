/**
 * projectsStore - the visible projects (workspaces with a name, a folder or two chats), kept for the sidebar, Home and the chat menu.
 *
 * The chat store decides what a project is (workspace_ops.py); this only holds its list. A chat's own implicit workspace is not in it, so
 * `of(conversation)` is the one question "is this chat in a project?". Pages that change projects call `refresh()` after the change.
 */
import { listProjects, type ProjectRow } from '#lib/services/workspaces.service.ts';
import { browser } from '$app/env';

class ProjectsStore {
	/** Newest activity first. */
	projects = $state<ProjectRow[]>([]);

	/** The list was read at least once (a sidebar shows nothing, not "none", before that). */
	isInitialized = $state(false);

	private byId = $derived(new Map(this.projects.map((project) => [project.id, project])));

	/** The chat whose "Make this a project" dialog is open (the dialog is mounted once, in the sidebar). */
	makingFor = $state<string | null>(null);

	/** The chat whose "Move to project" picker is open (mounted once, in the sidebar). */
	movingFor = $state<string | null>(null);

	private inflight: Promise<void> | null = null;

	private queued: Promise<void> | null = null;

	get(id: string): ProjectRow | undefined {
		return this.byId.get(id);
	}

	/** The project a chat is in, or undefined when its workspace is only its own. */
	of(conversation: { workspaceId?: string }): ProjectRow | undefined {
		return conversation.workspaceId ? this.byId.get(conversation.workspaceId) : undefined;
	}

	/**
	 * Read the list again. A failure leaves the list as it was (the pages that need the answer ask the service themselves). A call that comes while a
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

	private start(): Promise<void> {
		const run: Promise<void> = listProjects()
			.then((list) => {
				this.projects = list;
				this.isInitialized = true;
			})
			.catch(() => undefined)
			.finally(() => {
				if (this.inflight === run) this.inflight = null;
			});

		this.inflight = run;

		return run;
	}
}

export const projectsStore = new ProjectsStore();
