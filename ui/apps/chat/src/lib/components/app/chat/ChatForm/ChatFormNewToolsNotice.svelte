<script lang="ts">
	// One line under the chat form: a chat keeps the tool list it started with (so the server does not
	// re-read the whole chat), so tools that arrived later are used from a new chat. Never a silent gap.
	import { NEW_TOOLS_READY_LABEL } from '#lib/constants/index.ts';
	import { conversationsStore, toolsStore } from '#lib/stores/index.ts';

	const show = $derived(
		Boolean(conversationsStore.activeConversation) &&
			toolsStore.hasNewToolsReady(conversationsStore.activeConversation?.id ?? '')
	);
</script>

{#if show}
	<p class="mt-1.5 text-body-sm text-muted-foreground" data-new-tools-notice>{NEW_TOOLS_READY_LABEL}</p>
{/if}
