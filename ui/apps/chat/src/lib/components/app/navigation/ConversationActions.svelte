<script lang="ts">
	import {
		Archive,
		ArchiveRestore,
		Download,
		FolderInput,
		FolderPlus,
		ListChecks,
		PanelTopOpen,
		Pencil,
		Pin,
		PinOff,
		Trash2,
		Unlink
	} from '@lucide/svelte';
	import {
		HUGGING_FACE_ENABLED,
		SHARE_ACTION,
		SHORTCUT_DELETE_CONVERSATION,
		SHORTCUT_EDIT_CONVERSATION,
		SHORTCUT_EXPORT_CONVERSATION,
		SHORTCUT_PIN_CONVERSATION
	} from '#lib/constants/index.ts';
	import {
		conversationsStore,
		projectsStore,
		settingsStore,
		tabsStore,
		uiStore
	} from '#lib/stores/index.ts';
	import type { MenuAction } from '#lib/types/index.ts';
	import type { Snippet } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { describeError } from '#lib/services/store-error.ts';
	import { leaveProject } from '#lib/services/workspaces.service.ts';
	import { isMovableChat, movedWords } from '#lib/utils/project-label.ts';
	import { replyingWords } from '#lib/utils/replying-guard.ts';
	import { syncAfterProjectChange } from '#lib/services/project-sync.ts';
	import { chatStore } from '#lib/stores/chat/index.svelte.ts';

	interface Props {
		conversation: DatabaseConversation;
		/** The active conversation's menu shows the shortcuts, which act on it. */
		isActive?: boolean;
		/** Offer "Open in new tab"; a tab's own menu leaves it out. */
		showOpenInNewTab?: boolean;
		/** Actions of the caller's own, listed before the conversation's, with a separator between. */
		leadingActions?: MenuAction[];
		/** Enter the sidebar's selection mode; the action shows only when given. */
		onEnterSelectionMode?: () => void;
		/** Renders the menu that shows the actions. */
		children: Snippet<[MenuAction[]]>;
	}

	let {
		children,
		conversation,
		isActive = false,
		leadingActions = [],
		onEnterSelectionMode,
		showOpenInNewTab = true
	}: Props = $props();

	let canOpenInNewTab = $derived(
		showOpenInNewTab && Boolean(settingsStore.config.conversationTabs)
	);

	// a run's or a task's chat belongs to its job, so it is never moved
	const canMove = $derived(isMovableChat(conversation));
	const project = $derived(projectsStore.of(conversation));

	const replyingNow = () => replyingWords(chatStore.getAllLoadingChats(), [conversation.id], 'chat', 'Move it');

	// menus sit on clickable rows and tabs, so an action must not also click them
	function run(action: () => void) {
		return (event: Event) => {
			event.stopPropagation();
			action();
		};
	}

	function openMove() {
		const replying = replyingNow();

		if (replying) toast.error(replying);
		else projectsStore.movingFor = conversation.id;
	}

	async function leave() {
		const replying = replyingNow();

		if (replying) return void toast.error(replying);

		try {
			const out = await leaveProject(conversation.id);

			await syncAfterProjectChange([conversation.id]);
			toast.success(movedWords(null, out.cwdReset));
		} catch (failure) {
			toast.error(describeError(failure));
		}
	}

	let conversationActions = $derived<MenuAction[]>([
		...(canOpenInNewTab
			? [
					{
						icon: PanelTopOpen,
						label: 'Open in new tab',
						onclick: run(() => void tabsStore.openInNewTab(conversation.id))
					}
				]
			: []),
		{
			icon: conversation.pinned ? PinOff : Pin,
			label: conversation.pinned ? 'Unpin' : 'Pin',
			onclick: run(() => void conversationsStore.toggleConversationPin(conversation.id)),
			separator: canOpenInNewTab,
			shortcut: isActive ? SHORTCUT_PIN_CONVERSATION : undefined
		},
		// a filed-away chat rests out of the sidebar's sections; its menu, and the
		// search dialog that finds it, are how it comes back
		{
			icon: conversation.archived ? ArchiveRestore : Archive,
			label: conversation.archived ? 'Restore' : 'Archive',
			// filing away leaves the sidebar, so it asks first; restoring does not
			onclick: run(() => {
				if (conversation.archived) {
					void conversationsStore.setConversationArchived(conversation.id, false);

					return;
				}

				uiStore.openConversationArchive(conversation.id);
			})
		},
		{
			icon: Pencil,
			label: 'Edit',
			onclick: run(() => uiStore.openConversationRename(conversation.id)),
			shortcut: isActive ? SHORTCUT_EDIT_CONVERSATION : undefined
		},
		// a chat that is only its own workspace can become a project; one already in a project is moved with "Move to project"
		...(canMove && !projectsStore.of(conversation)
			? [{ icon: FolderPlus, label: 'Make this a project', onclick: run(() => (projectsStore.makingFor = conversation.id)) }]
			: []),
		...(canMove
			? [{ icon: FolderInput, label: 'Move to project', onclick: run(openMove) }]
			: []),
		...(canMove && project
			? [{ icon: Unlink, label: 'Remove from project', onclick: run(() => void leave()) }]
			: []),
		{
			icon: Download,
			label: 'Export',
			onclick: run(() => void conversationsStore.downloadConversation(conversation.id)),
			shortcut: isActive ? SHORTCUT_EXPORT_CONVERSATION : undefined
		},
		...(HUGGING_FACE_ENABLED
			? [
					{
						...SHARE_ACTION,
						onclick: run(() => uiStore.openConversationShare({ conversationId: conversation.id }))
					}
				]
			: []),
		...(onEnterSelectionMode
			? [{ icon: ListChecks, label: 'Select', onclick: run(onEnterSelectionMode) }]
			: []),
		{
			icon: Trash2,
			label: 'Delete',
			onclick: run(() => uiStore.openConversationDelete(conversation.id)),
			separator: true,
			shortcut: isActive ? SHORTCUT_DELETE_CONVERSATION : undefined,
			variant: 'destructive'
		}
	]);

	// the caller's own actions come first, and the conversation's start under a separator
	let actions = $derived<MenuAction[]>(
		leadingActions.length
			? [
					...leadingActions,
					{ ...conversationActions[0], separator: true },
					...conversationActions.slice(1)
				]
			: conversationActions
	);
</script>

{@render children(actions)}

