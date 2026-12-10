<script lang="ts">
	/**
	 * Where a scheduled job was made: "<prefix> <chat name>" linking to that chat, or "<prefix> a chat that was deleted" (no link).
	 * Nothing at all for a job with no parent (a task, a built-in job, or one made before the link existed). One component for the
	 * run chat, the job page and the Scheduled list, so they never differ.
	 */
	import { RouterService } from '#lib/services/router.service.ts';
	import { conversationsStore } from '#lib/stores/index.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { parentPrefix } from '#lib/utils/parent-prefix.ts';

	let { class: className = '', parent, prefix, project, title }: { class?: string; parent: string | null | undefined; prefix: string; project?: string | null; title?: string | null } = $props();

	// the chat's live name when it is loaded, else the name the store gave; a chat missing from the store (title empty) is "deleted"
	const live = $derived(parent ? conversationsStore.conversations.find((c) => c.id === parent)?.name : undefined);
	const name = $derived(live ?? title ?? '');
</script>

{#if parent}
	{#if name}
		<span class={className} data-parent-state="chat" data-testid="parent-chat">
			{parentPrefix(prefix, project)}

			<a class="inline-flex min-h-11 items-center underline underline-offset-2 sm:min-h-0" data-parent-id={parent} data-testid="parent-chat-link" href={RouterService.chat(parent)} onclick={(event) => { event.preventDefault(); void goto(RouterService.chat(parent)); }}>{name}</a>
		</span>
	{:else}
		<span class={className} data-parent-state="deleted" data-testid="parent-chat">{parentPrefix(prefix, project)} a chat that was deleted</span>
	{/if}
{/if}
