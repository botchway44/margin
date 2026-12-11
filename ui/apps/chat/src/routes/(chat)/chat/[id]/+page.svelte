<script lang="ts">
	import { DialogModelNotAvailable } from '#lib/components/app/index.ts';
	import { APP_NAME, ROUTES, URL_PARAMS } from '#lib/constants/index.ts';
	import { chatStore, conversationsStore, modelsStore } from '#lib/stores/index.ts';
	import { openingChat } from '#lib/stores/opening-chat.svelte.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { afterNavigate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { onDestroy } from 'svelte';
	import { toast } from 'svelte-sonner';

	let chatId = $derived(page.params.id);
	let currentChatId: string | undefined = undefined;

	// URL parameters for prompt and model selection
	let qParam = $derived(page.url.searchParams.get(URL_PARAMS.QUERY));
	let modelParam = $derived(page.url.searchParams.get(URL_PARAMS.MODEL));

	// Dialog state for model not available error
	let showModelNotAvailable = $state(false);
	let requestedModelName = $state('');
	let availableModelNames = $derived(modelsStore.models.map((m) => m.model));

	// Track if URL params have been processed for this chat
	let urlParamsProcessed = $state(false);

	/**
	 * Clear URL params after message is sent to prevent re-sending on refresh
	 */
	function clearUrlParams() {
		const url = new URL(page.url.href);

		url.searchParams.delete(URL_PARAMS.QUERY);
		url.searchParams.delete(URL_PARAMS.MODEL);

		goto(url.toString(), { replace: true, shallow: true });
	}

	async function handleUrlParams() {
		// Ensure models are loaded first
		await modelsStore.fetch();

		// Handle model parameter - select model if provided
		if (modelParam) {
			const model = modelsStore.findModelByName(modelParam);

			if (model) {
				try {
					await modelsStore.selectModelById(model.id);
				} catch (error) {
					console.error('Failed to select model:', error);
					requestedModelName = modelParam;
					showModelNotAvailable = true;

					return;
				}
			} else {
				// Model not found - show error dialog
				requestedModelName = modelParam;
				showModelNotAvailable = true;

				return;
			}
		}

		// Handle ?q= parameter - send message in current conversation
		if (qParam !== null) {
			await chatStore.sendMessage(qParam);
			// Clear URL params after message is sent
			clearUrlParams();
		} else if (modelParam) {
			// Clear params even if no message was sent (just model selection)
			clearUrlParams();
		}

		urlParamsProcessed = true;
	}

	// leaving the chat pages: nothing is being opened any more, or the next page would show a skeleton for ever
	onDestroy(() => openingChat.end());

	/** Reads the chat from the store, then attaches to its stream. Messages are skeletons until it is here (`openingChat`). */
	async function openChat(id: string): Promise<void> {
		const attempt = openingChat.begin(() => openChat(id));

		let success = false;
		let failed = false;

		try {
			success = await conversationsStore.loadConversation(id);
		} catch (error) {
			// the store could not answer: that is not "the chat is gone", so show the error with Retry and stay here
			console.error('Failed to load conversation:', error);
			failed = true;
		}

		// a newer click opened another chat meanwhile: it owns the skeleton now
		if (chatId !== id) return;

		openingChat.end(attempt, failed);

		if (failed) return;

		if (!success) {
			// replace the dead entry, or Back from the new chat lands on it and bounces forward again (a trap);
			// and say why the person is somewhere else
			toast.info('That chat is no longer here. Here is a new one.');
			await goto(resolve(ROUTES.START), { replace: true });

			return;
		}

		chatStore.syncLoadingStateForChat(id);
		// server probe (with localStorage fallback) and attach
		await chatStore.discoverActiveStream(id);
		// a message queued here may have finished its turn while another chat was open
		await chatStore.flushPendingMessage(id);

		if ((qParam !== null || modelParam !== null) && !urlParamsProcessed) {
			await handleUrlParams();
		}
	}

	afterNavigate(() => {
		setTimeout(() => {
			void modelsStore.selectModelFromLastAssistantResponse();
		}, 100);
	});

	$effect(() => {
		if (chatId && chatId !== currentChatId) {
			currentChatId = chatId;
			urlParamsProcessed = false; // Reset for new chat

			// Skip loading if this conversation is already active (e.g., just created)
			if (conversationsStore.activeConversation?.id === chatId) {
				void chatStore.discoverActiveStream(chatId);

				if ((qParam !== null || modelParam !== null) && !urlParamsProcessed) {
					handleUrlParams();
				}

				return;
			}

			void openChat(chatId);
		}
	});

	$effect(() => {
		if (typeof window === 'undefined' || typeof document === 'undefined') return;

		// when the tab comes back to the foreground, re-run discovery to catch any race
		// where the initial mount probe missed an active session
		const onVisibility = () => {
			if (document.visibilityState !== 'visible') return;

			if (!chatId) return;

			void chatStore.discoverActiveStream(chatId);
		};

		document.addEventListener('visibilitychange', onVisibility);

		return () => document.removeEventListener('visibilitychange', onVisibility);
	});
</script>

<svelte:head>
	<title>{conversationsStore.activeConversation?.name || 'Chat'} - {APP_NAME}</title>
</svelte:head>

<DialogModelNotAvailable
	bind:open={showModelNotAvailable}
	availableModels={availableModelNames}
	modelName={requestedModelName}
/>
