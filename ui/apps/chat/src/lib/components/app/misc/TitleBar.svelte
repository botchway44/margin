<script lang="ts">
	import * as Tooltip from '@ggml-org/llama-ui/ui/tooltip';
	import { ChevronLeft, ChevronRight } from '@lucide/svelte';
	import { shortcutText } from '#lib/constants/shortcut-registry.ts';
	import { navHistory } from '#lib/stores/nav-history.svelte.ts';
	import { onMount } from 'svelte';

	onMount(() => navHistory.start());

	const key =
		'flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40 max-md:size-11';
</script>

<!-- The desktop app's own title bar (the window has no native one): the whole strip drags the window, the keys opt out.
     The traffic lights sit at the left (desktop/main.js), the keys just right of them. The empty right end is kept
     free for a control that belongs there later. -->
<header class="titlebar fixed inset-x-0 top-0 z-30 flex items-center" data-testid="titlebar">
	<div class="titlebar-keys flex items-center gap-1" data-testid="titlebar-keys">
		<Tooltip.Root>
			<Tooltip.Trigger
				aria-label="Back"
				aria-keyshortcuts="Meta+BracketLeft"
				class={key}
				data-testid="nav-back"
				disabled={!navHistory.canGoBack}
				onclick={() => navHistory.back()}
			>
				<ChevronLeft class="size-5" />
			</Tooltip.Trigger>

			<Tooltip.Content class="z-9999"><span>Back  {shortcutText('go-back')}</span></Tooltip.Content>
		</Tooltip.Root>

		<Tooltip.Root>
			<Tooltip.Trigger
				aria-label="Forward"
				aria-keyshortcuts="Meta+BracketRight"
				class={key}
				data-testid="nav-forward"
				disabled={!navHistory.canGoForward}
				onclick={() => navHistory.forward()}
			>
				<ChevronRight class="size-5" />
			</Tooltip.Trigger>

			<Tooltip.Content class="z-9999"><span>Forward  {shortcutText('go-forward')}</span></Tooltip.Content>
		</Tooltip.Root>
	</div>
</header>

<style>
	.titlebar {
		height: var(--titlebar-h);
		-webkit-app-region: drag;
	}

	/* clear of the traffic lights (they end near x = 74) */
	.titlebar-keys {
		margin-left: 84px;
		-webkit-app-region: no-drag;
	}
</style>
