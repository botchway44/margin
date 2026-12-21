/**
 * What the Files "This chat" list lets the person do to a folder, in place (C-497): make it the chat's working folder, take it off the project (one confirm that names how many
 * chats it touches), and add a folder with the picker the Projects page already uses. Every step reuses what exists: `setCwd` + `recordCwdChange` (the composer chip), `detachFolder` /
 * `attachFolder` (the Projects page) and `getProject` (its chat count). The page never holds a machine path for a folder: the `~/...` the store shows is turned back into one here,
 * with the home folder the tools already know.
 */
import type { RootRow } from '#lib/services/chat-roots.service.ts';
import { syncAfterProjectChange } from '#lib/services/project-sync.ts';
import { describeError } from '#lib/services/store-error.ts';
import {
	attachFolder,
	detachFolder,
	getProject,
	projectsWithFolder
} from '#lib/services/workspaces.service.ts';
import { chatStore } from '#lib/stores/chat/index.svelte.ts';
import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
import { projectsStore } from '#lib/stores/projects.svelte.ts';
import { toolsStore } from '#lib/stores/tools.svelte.ts';
import { folderLabelOf } from '#lib/utils/project-label.ts';
import { replyingWords } from '#lib/utils/replying-guard.ts';

/** said when a `~/` folder cannot be turned back into a real path: the tools (which know the home folder) are off or did not answer */
const HOME_UNKNOWN = 'Margin could not find your home folder (it needs the tools turned on to), so nothing was changed.';

/** the person's `~/Documents/x` as the absolute path the store keeps; null when the home folder is not known */
export function expandHome(shown: string, home: string | null): string | null {
	if (!shown.startsWith('~')) return shown;

	if (home === null) return null;

	return shown === '~' ? home : `${home.replace(/\/$/, '')}${shown.slice(1)}`;
}

/** what the person was looking at when the question was asked: the answer only acts on that same chat and project */
interface Asked {
	chat: string;
	workspace: string;
}

export type PendingAction =
	| ({
			kind: 'remove';
			row: RootRow;
			path: string;
			chatIds: string[];
			chats: number;
			project: string | null;
	  } & Asked)
	| ({ kind: 'attach'; path: string; also: string[] } & Asked);

export class RootActions {
	busy = $state(false);
	/** a refusal shown inside the confirm screen */
	error = $state('');
	/** the words of the last thing that happened (or failed): the list says it in place */
	note = $state<{ text: string; bad: boolean } | null>(null);
	/** the one question being asked (the confirm screen) */
	pending = $state<PendingAction | null>(null);

	/** the chat on screen is in a real project (set by the panel from the chat's project); otherwise the folder belongs to the chat alone and the words say "this chat" */
	project = $state(false);

	get canAdd(): boolean {
		return (
			this.canTakeOff &&
			typeof window !== 'undefined' &&
			typeof window.desktop?.pickFolder === 'function'
		);
	}

	/** the chat's workspace can hold attached folders: a chat with none, and the one every scheduled run shares (`me`), have no record to attach to or take off */
	get canTakeOff(): boolean {
		return this.workspace !== null && this.workspace !== 'me';
	}

	/** the project (workspace) of the chat on screen, and its name when it is a project */
	get workspace(): string | null {
		const open = conversationsStore.activeConversation;

		return open !== null && open.id === this.chat() ? (open.workspaceId ?? null) : null;
	}

	/** "Take off the project": finds how many chats it touches first, then asks once. */
	async askRemove(row: RootRow): Promise<void> {
		this.note = null;
		this.error = '';

		const workspace = this.workspace;
		const chat = this.chat();
		const path = await this.absolute(row);

		if (this.chat() !== chat) return;

		if (workspace === null || chat === null || path === null)
			return this.say(path === null ? HOME_UNKNOWN : 'That folder could not be taken off just now. Reload the page and try again.', true);

		try {
			const detail = await getProject(workspace);

			// another chat came on screen while the count was being read: its panel must not show this chat's question
			if (this.chat() !== chat) return;

			this.pending = {
				chat,
				chatIds: detail.chats.map((c) => c.id),
				chats: Math.max(1, detail.chats.length),
				kind: 'remove',
				path,
				project: detail.project ? detail.name : null,
				row,
				workspace
			};
		} catch (error) {
			if (this.chat() !== chat) return;

			this.say(`Could not check which chats this touches: ${describeError(error)}`, true);
		}
	}

	cancel(): void {
		this.pending = null;
		this.error = '';
	}

	async confirm(): Promise<void> {
		const current = this.pending;

		if (current === null || this.busy) return;

		// the question belongs to the chat and project it was asked in: a different chat (or a chat moved to another project) since means nothing is done
		if (this.chat() !== current.chat || this.workspace !== current.workspace) {
			this.reset();
			this.say('The chat changed, so nothing was done. Ask again from the chat you meant.', true);

			return;
		}

		const workspace = current.workspace;

		if (current.kind === 'remove') {
			const words = replyingWords(
				chatStore.getAllLoadingChats(),
				current.chatIds,
				'project',
				'Take the folder off'
			);

			if (words) {
				this.error = words;

				return;
			}
		}

		this.busy = true;
		this.error = '';

		try {
			if (current.kind === 'attach') {
				await attachFolder(workspace, current.path, 'ask');
				this.say(`${folderLabelOf(current.path)} was added. It asks each time.`);
			} else {
				const out = await detachFolder(workspace, current.path);

				await syncAfterProjectChange(out.reset);
				this.say(`${current.row.label} was taken off. The folder itself is untouched.`);
			}

			this.pending = null;
			void projectsStore.refresh();
			await this.reload();
		} catch (error) {
			this.error = describeError(error);
		}

		this.busy = false;
	}

	/** `chat`: the chat on screen; `reload`: reads the list again after a change */
	constructor(
		private readonly chat: () => string | null,
		private readonly reload: () => Promise<void>
	) {}

	/** "Make this the working folder": this chat only. The "Made in this chat" row gives the chat its own folder back. */
	async makeWorking(row: RootRow): Promise<void> {
		this.note = null;

		const chat = this.chat();
		const target = row.own ? null : await this.absolute(row);

		// the home folder was being looked up while another chat came on screen: the change would land on that chat
		if (chat === null) return;

		if (this.chat() !== chat)
			return this.say('The chat changed, so the working folder was not changed.', true);

		if (!row.own && target === null)
			return this.say(HOME_UNKNOWN, true);

		try {
			await conversationsStore.preferences.setCwd(target);
			await chatStore.recordCwdChange(target);
			this.say(
				row.own
					? 'This chat works in its own folder again.'
					: `${row.label} is now this chat's working folder.`
			);
			await this.reload();
		} catch (error) {
			this.say(describeError(error), true);
		}
	}

	/** "Add a folder": the desktop picker, then ONE confirm. */
	async pick(): Promise<void> {
		this.note = null;

		const workspace = this.workspace;
		const chat = this.chat();

		try {
			const chosen = await window.desktop?.pickFolder?.({
				title: 'Choose a folder to add to this chat'
			});

			if (!chosen || workspace === null || chat === null || this.chat() !== chat) return;

			const also = (await projectsWithFolder(chosen, workspace)).map((p) => p.name);

			if (this.chat() !== chat) return;

			this.error = '';
			this.pending = { also, chat, kind: 'attach', path: chosen, workspace };
		} catch (error) {
			this.say(describeError(error), true);
		}
	}

	/** Another chat came on screen: nothing asked or said for the one before stays. */
	reset(): void {
		this.pending = null;
		this.error = '';
		this.note = null;
	}

	private async absolute(row: RootRow): Promise<string | null> {
		return expandHome(row.path, await toolsStore.resolveServerHome());
	}

	private say(text: string, bad = false): void {
		this.note = { bad, text };
	}
}
