<script lang="ts">
	import { Bell } from '@lucide/svelte';
	import CountBadge from '#lib/components/app/badges/CountBadge.svelte';
	import { ROUTES, shortcutText } from '#lib/constants/index.ts';
	import { deviceStore } from '#lib/stores/index.ts';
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

<!-- top right: the unread count (while there is something to read) and the side panel's switch. Pinned to the
     far right of the window strip always; the panel sits below the strip (SidePanel clears it where there is none) -->
<div class="fixed right-3 top-(--topbar-centre) -translate-y-1/2 z-40 flex items-center gap-2 no-drag" data-testid="top-right-keys">
	{#if updatesStore.unread > 0}
		<button
			aria-label="{updatesStore.unread} unread updates from scheduled tasks"
			class="flex items-center gap-1.5 rounded-full border bg-card px-3 py-1.5 text-body-sm hover:bg-accent"
			onclick={show}
			type="button"
		>
			<Bell class="size-4" />

			<CountBadge count={updatesStore.unread} data-testid="updates-pill-count" />
		</button>
	{/if}

	{#if !deviceStore.isMobile && !sidePanel.isOpen}
		<button aria-label="Open the side panel" class="flex size-8 items-center justify-center rounded-full border bg-card text-muted-foreground hover:bg-accent hover:text-foreground" data-testid="side-panel-toggle" onclick={() => sidePanel.toggle()} title="Files, browser and tasks  {shortcutText('toggle-panel')}" type="button">
			<SidebarSimpleIcon mirrored size={16} />
		</button>
	{/if}
</div>

<style>
	/* sits over the desktop title strip, which is a window-drag area: without this, a real click on the bell or the
	   panel key is taken as the start of a window drag and does nothing (Electron only; harmless in a browser) */
	.no-drag {
		-webkit-app-region: no-drag;
	}
</style>
