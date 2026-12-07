<script lang="ts">
	import { Bell } from '@lucide/svelte';
	import DialogSettingsChat from '#lib/components/app/dialogs/DialogSettingsChat.svelte';
	import { updatesStore } from '#lib/stores/updates.svelte.ts';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';

	let open = $state(false);

	onMount(() => {
		updatesStore.onNew = (fresh) => {
			const urgent = fresh.find((i) => i.urgent) ?? fresh[0];

			toast.info(fresh.length === 1 ? `${urgent.jobName}: ${urgent.title}` : `${fresh.length} new updates from scheduled tasks`, {
				action: { label: 'View', onClick: () => (open = true) },
				description: fresh.length === 1 ? urgent.body.slice(0, 140) : undefined
			});
		};
		updatesStore.start();
	});
</script>

<!-- the unread count, always in view while there is something to read -->
{#if updatesStore.unread > 0}
	<button
		aria-label="{updatesStore.unread} unread updates from scheduled tasks"
		class="fixed top-3 right-3 z-40 flex items-center gap-1.5 rounded-full border bg-card px-3 py-1.5 text-body-sm hover:bg-accent"
		onclick={() => (open = true)}
		type="button"
	>
		<Bell class="size-4" />

		<span class="font-medium">{updatesStore.unread}</span>
	</button>
{/if}

<DialogSettingsChat bind:open initialSection="updates" onOpenChange={() => updatesStore.refresh()} />
