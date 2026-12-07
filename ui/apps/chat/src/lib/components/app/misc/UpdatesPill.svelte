<script lang="ts">
	import { Bell } from '@lucide/svelte';
	import DialogSettingsChat from '#lib/components/app/dialogs/DialogSettingsChat.svelte';
	import { deviceStore } from '#lib/stores/index.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import { updatesStore } from '#lib/stores/updates.svelte.ts';
	import SidebarSimpleIcon from 'phosphor-svelte/lib/SidebarSimpleIcon';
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

<!-- top right: the unread count (while there is something to read) and the side panel's switch; they move left
     of the panel when it is open, so its own header stays free -->
<div style:right="{sidePanel.isOpen && !deviceStore.isMobile ? sidePanel.clamp(sidePanel.width) + 12 : 12}px" class="fixed top-3 z-40 flex items-center gap-2">
	{#if updatesStore.unread > 0}
		<button
			aria-label="{updatesStore.unread} unread updates from scheduled tasks"
			class="flex items-center gap-1.5 rounded-full border bg-card px-3 py-1.5 text-body-sm hover:bg-accent"
			onclick={() => (open = true)}
			type="button"
		>
			<Bell class="size-4" />

			<span class="font-medium">{updatesStore.unread}</span>
		</button>
	{/if}

	{#if !deviceStore.isMobile && !sidePanel.isOpen}
		<button aria-label="Open the side panel" class="flex size-8 items-center justify-center rounded-full border bg-card text-muted-foreground hover:bg-accent hover:text-foreground" data-testid="side-panel-toggle" onclick={() => sidePanel.toggle()} title="Files, browser and tasks" type="button">
			<SidebarSimpleIcon mirrored size={16} />
		</button>
	{/if}
</div>

<DialogSettingsChat bind:open initialSection="updates" onOpenChange={() => updatesStore.refresh()} />
