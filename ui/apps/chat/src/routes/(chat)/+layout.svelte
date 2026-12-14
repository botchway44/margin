<script lang="ts">
	import { ChatScreen, ChatTabs } from '#lib/components/app/index.ts';
	import { NEW_CHAT_TAB_ID } from '#lib/constants/index.ts';
	import { modelsStore, settingsStore, tabsStore } from '#lib/stores/index.ts';
	import { page } from '$app/state';
	import { onMount } from 'svelte';

	let { children } = $props();

	// the new-chat screen is the bare `#/` route (no conversation id)
	let showCenteredEmpty = $derived(!page.params.id);

	let showTabs = $derived(
		Boolean(settingsStore.config.conversationTabs) &&
			(page.params.id || tabsStore.openTabs.some((id) => id !== NEW_CHAT_TAB_ID))
	);

	// A chat opened directly (a link, a reload) has no model list yet: on a router the form keeps Send off with
	// "Selected model is not available" until it is read. One read, shared with any page that asks too (C-348).
	onMount(() => {
		modelsStore.fetch().catch((error) => console.warn('Could not read the model list:', error));
	});

	$effect(() => {
		const id = page.params.id ?? (page.route.id === '/(chat)' ? NEW_CHAT_TAB_ID : undefined);

		if (id && settingsStore.config.conversationTabs) {
			tabsStore.syncWithRoute(id);
		}
	});
</script>

<!-- the offset is the tab bar's full height (pt-3.25 + h-10), so the chat
     column still fits the viewport and only scrolls when the messages overflow -->
<div class={showTabs ? 'md:[--chat-tabs-height:3.3125rem] md:[--chat-tabs-offset:3.3125rem]' : ''}>
	{#if showTabs}
		<ChatTabs />
	{/if}

	<ChatScreen {showCenteredEmpty} />
</div>

{@render children?.()}
