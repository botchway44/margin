<script lang="ts">
	import BoardRemovalsLine from '#lib/components/app/chat/ChatScreen/BoardRemovalsLine.svelte';
	import SignedInUseLine from '#lib/components/app/chat/ChatScreen/SignedInUseLine.svelte';
	import LiveRunRefresh from '#lib/components/app/chat/LiveRunRefresh.svelte';
	import { ChatForm } from '#lib/components/app/index.ts';
	import ChatJobsLine from '#lib/components/app/scheduled/ChatJobsLine.svelte';
	import PinLine from '#lib/components/app/selection/PinLine.svelte';
	import TaskRunCard from '#lib/components/app/tasks/TaskRunCard.svelte';
	import { SETTINGS_KEYS, SYSTEM_MESSAGE_PLACEHOLDER } from '#lib/constants/index.ts';
	import { useDraftMessages } from '#lib/hooks/use-draft-messages.svelte.ts';
	import { annotateStore } from '#lib/stores/annotate.svelte.ts';
	import { askStore } from '#lib/stores/ask.svelte.ts';
	import { chatStore, conversationsStore, deviceStore, settingsStore } from '#lib/stores/index.ts';
	import { runTaskStore } from '#lib/stores/run-task.svelte.ts';
	import { mergeMessage } from '#lib/utils/annotate/send-plan.ts';
	import { askTarget, chatIdOnPage } from '#lib/utils/ask/target.ts';
	import { hapticTap, shouldTypeToFocus } from '#lib/utils/index.ts';
	import { afterNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount, tick } from 'svelte';

	interface Props {
		class?: string;
		disabled?: boolean;
		isLoading?: boolean;
		onFileRemove?: (fileId: string) => void;
		onFileUpload?: (files: File[]) => void;
		onSend?: (message: string, files?: ChatUploadedFile[]) => Promise<boolean>;
		onStop?: () => void;
		uploadedFiles?: ChatUploadedFile[];
	}

	let {
		class: className,
		disabled = false,
		isLoading = false,
		onFileRemove,
		onFileUpload,
		onSend,
		onStop,
		uploadedFiles = $bindable([])
	}: Props = $props();

	let chatFormRef: ChatForm | undefined = $state(undefined);

	let formWrapperEl: HTMLDivElement | undefined = $state();
	let chatId = $derived(page.params.id as string | undefined);

	$effect(() => {
		if (!formWrapperEl) return;

		const formEl = formWrapperEl.querySelector('form') as HTMLElement | null;

		if (!formEl) return;

		const updateHeight = () => {
			// the task card of a run chat (if shown) sits right above the form and takes room too
			const card = formWrapperEl?.querySelector('[data-testid="task-card"]');
			const pinLine = formWrapperEl?.querySelector('[data-testid="pin-line"]');
			const removalsLine = formWrapperEl?.querySelector('[data-testid="board-removals-line"]');
			const height = Math.round(
				formEl.getBoundingClientRect().height +
					(card ? card.getBoundingClientRect().height + 8 : 0) +
					(pinLine ? pinLine.getBoundingClientRect().height + 8 : 0) +
					(removalsLine ? removalsLine.getBoundingClientRect().height + 8 : 0)
			);

			document.documentElement.style.setProperty('--chat-form-height', `${height}px`);
		};

		updateHeight();

		const resizeObserver = new ResizeObserver(updateHeight);

		resizeObserver.observe(formEl);
		resizeObserver.observe(formWrapperEl);

		return () => {
			resizeObserver.disconnect();
			document.documentElement.style.removeProperty('--chat-form-height');
		};
	});
	let hasLoadingAttachments = $derived(uploadedFiles.some((f) => f.isLoading));
	let message = $state('');
	let previousIsLoading = $derived(isLoading);

	let isSystemMode = $state(false);
	let stashedDraft = $state<{ files: ChatUploadedFile[]; message: string } | null>(null);

	const { clearDraft } = useDraftMessages({
		getChatId: () => chatId,
		getFiles: () => (isSystemMode ? (stashedDraft?.files ?? []) : uploadedFiles),
		getMessage: () => (isSystemMode ? (stashedDraft?.message ?? '') : message),
		setFiles: (f) => (uploadedFiles = f),
		setMessage: (m) => (message = m)
	});

	// Mark up's Send: the marked-up picture and its words are ADDED to this chat's box (what is already typed stays), and the cursor goes there.
	// The model is not called: the person edits and presses Send.
	$effect(() => {
		const inbox = annotateStore.inbox;

		if (!inbox || inbox.chatId !== chatId || isSystemMode) return;

		message = mergeMessage(message, inbox.message);
		uploadedFiles = [...uploadedFiles, ...inbox.files];
		annotateStore.takeInbox(inbox.seq);
		void tick().then(() => {
			chatFormRef?.expandForMessage();
			chatFormRef?.focus();
		});
	});

	function handleFilesAdd(files: File[]) {
		onFileUpload?.(files);
	}

	async function handleSubmit() {
		if (isSystemMode) return handleSystemSubmit();

		if ((!message.trim() && uploadedFiles.length === 0 && askStore.count(askTarget(chatIdOnPage(page.route.id, page.params.id)).key) === 0) || disabled || hasLoadingAttachments)
			return;

		if (!chatFormRef?.checkModelSelected()) return;

		// the message goes: a phone confirms it by feel. Before any await, so it still runs inside
		// the tap or keypress that sent it, which iOS needs to play the tick
		hapticTap();

		const messageToSend = message.trim();
		const filesToSend = [...uploadedFiles];

		message = '';
		uploadedFiles = [];
		clearDraft();

		// a reply in a run chat answers the task that run handed over (when it is waiting for an answer)
		void runTaskStore.answerFromReply(messageToSend);

		// called in the same task: the page still sees the form as it was sent (expanded or not)
		const success = await onSend?.(messageToSend, filesToSend);

		if (!success) {
			message = messageToSend;
			uploadedFiles = filesToSend;
			await tick();
			chatFormRef?.expandForMessage();
		}
	}

	// The form itself turns into the system message editor, whether or not the conversation
	// shows its system message

	function handleSystemPromptClick() {
		const existing = conversationsStore.systemMessage;

		stashedDraft = { files: uploadedFiles, message };
		const current = conversationsStore.activeConversation
			? existing?.content
			: chatStore.pendingSystemMessage;

		message = current && current !== SYSTEM_MESSAGE_PLACEHOLDER ? current : '';
		uploadedFiles = [];
		isSystemMode = true;
		void tick().then(() => chatFormRef?.focus());
	}

	function exitSystemMode(restoreDraft: boolean) {
		isSystemMode = false;

		if (restoreDraft && stashedDraft) {
			message = stashedDraft.message;
			uploadedFiles = stashedDraft.files;
		}

		stashedDraft = null;
		void tick().then(() => chatFormRef?.focus());
	}

	async function handleSystemSubmit() {
		const content = message.trim();

		if (!content) return;

		const draft = stashedDraft ?? { files: [], message: '' };

		isSystemMode = false;
		stashedDraft = null;
		message = draft.message;
		uploadedFiles = draft.files;

		await chatStore.saveSystemPrompt(content);
	}

	function handleUploadedFileRemove(fileId: string) {
		onFileRemove?.(fileId);
	}

	export function openWorkingDirectoryPicker() {
		chatFormRef?.openWorkingDirectoryPicker();
	}

	// Auto-focus must not steal focus already claimed elsewhere (e.g. the system
	// message editor opened just before a navigation)
	function focusFormUnlessCaptured() {
		const active = document.activeElement;

		if (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement) return;

		chatFormRef?.focus();
	}

	// Typing while nothing takes text starts the message: focused during keydown, the
	// character the key types lands in the form
	function handleWindowKeydown(event: KeyboardEvent) {
		if (isSystemMode && event.key === 'Escape') {
			exitSystemMode(true);

			return;
		}

		if (disabled || deviceStore.isMobile || !shouldTypeToFocus(event)) return;

		chatFormRef?.focus();
	}

	onMount(() => {
		if (!deviceStore.isMobile) {
			setTimeout(focusFormUnlessCaptured, 100);
		}
	});

	afterNavigate((navigation) => {
		if (navigation?.from != null && !deviceStore.isMobile) {
			setTimeout(focusFormUnlessCaptured, 100);
		}
	});

	$effect(() => {
		if (previousIsLoading && !isLoading) {
			setTimeout(focusFormUnlessCaptured, 10);
		}

		previousIsLoading = isLoading;
	});
</script>

<svelte:window onkeydown={handleWindowKeydown} />

<div bind:this={formWrapperEl} class="chat-screen-form-wrapper">
	{#if page.params.id}<LiveRunRefresh /><TaskRunCard /><PinLine /><BoardRemovalsLine chat={chatId} /><SignedInUseLine chat={chatId} /><ChatJobsLine />{/if}

	<ChatForm
		bind:this={chatFormRef}
		bind:uploadedFiles
		bind:value={message}
		class="mx-auto max-w-3xl {className}"
		{disabled}
		expandable
		{isLoading}
		onFilesAdd={handleFilesAdd}
		{onStop}
		onSubmit={handleSubmit}
		onSystemPromptClick={handleSystemPromptClick}
		onUploadedFileRemove={handleUploadedFileRemove}
		placeholder={isSystemMode ? 'System message...' : undefined}
		showBackgroundTasks
		singleRow={settingsStore.config[SETTINGS_KEYS.SINGLE_ROW_CHAT_FORM] !== false}
		systemMode={isSystemMode}
	/>
</div>
