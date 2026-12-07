<script lang="ts">
	import { Bell } from '@lucide/svelte';
	import { ROUTES } from '#lib/constants/index.ts';
	import { deviceStore } from '#lib/stores/index.ts';
	import { runsRail } from '#lib/stores/runs-rail.svelte.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import { updatesStore } from '#lib/stores/updates.svelte.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { resolve } from '$app/paths';
	import SidebarSimpleIcon from 'phosphor-svelte/lib/SidebarSimpleIcon';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';

	const show = () => goto(resolve(ROUTES.UPDATES));

	onMount(() => {
		updatesStore.onNew = (fresh) => {
			const urgent = fresh.find((i) => i.urgent) ?? fresh[0];

			toast.info(fresh.length === 1 ? `${urgent.jobName}: ${urgent.title}` : `${fresh.length} new updates from scheduled tasks`, {
				action: { label: 'View', onClick: show },
				description: fresh.length === 1 ? urgent.body.slice(0, 140) : undefined
			});
		};
		updatesStore.start();
	});
</script>

<!-- top right: the unread count (while there is something to read) and the side panel's switch; they move left
     of the panel (and the Runs rail) when it is open, so its own header stays free -->
<div style:right="{(sidePanel.isOpen && !deviceStore.isMobile ? sidePanel.clamp(sidePanel.width) : 0) + runsRail.reserved + 12}px" class="fixed top-[max(0.75rem,calc((var(--titlebar-h)-2rem)/2))] z-40 flex items-center gap-2" data-testid="top-right-keys">
	{#if updatesStore.unread > 0}
		<button
			aria-label="{updatesStore.unread} unread updates from scheduled tasks"
			class="flex items-center gap-1.5 rounded-full border bg-card px-3 py-1.5 text-body-sm hover:bg-accent"
			onclick={show}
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
