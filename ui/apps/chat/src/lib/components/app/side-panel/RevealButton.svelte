<script lang="ts">
	/**
	 * "Show in Finder": selects the file or folder in Finder (it only reveals, never opens: a model-made `x.app` would run). Drawn only in the desktop app and only for a chat's own
	 * item (`@chat/<id>/<rel>`). `row`: the trailing icon button of a list row (hover or focus at 1024 px and up, always below, 44 px on a touch width); `bar`: beside a header's words.
	 */
	import { revealable } from '#lib/services/reveal.service.ts';
	import { revealNotice } from '#lib/utils/reveal-notice.svelte.ts';
	import FolderOpenIcon from 'phosphor-svelte/lib/FolderOpenIcon';

	let {
		label = 'Show in Finder',
		open,
		placement = 'row',
		tabindex = 0
	}: { label?: string; open: string; placement?: 'bar' | 'row'; tabindex?: number } = $props();

	const place = {
		bar: 'size-11 lg:size-8',
		row: 'absolute top-1/2 right-1 size-11 -translate-y-1/2 lg:size-8 lg:opacity-0 lg:group-hover/reveal:opacity-100 lg:group-focus-within/reveal:opacity-100 lg:focus-visible:opacity-100'
	};
</script>

{#if revealable(open)}
	<button
		aria-label={label}
		class="flex shrink-0 items-center justify-center rounded-md text-muted-foreground transition-opacity hover:bg-muted hover:text-foreground focus-visible:bg-muted focus-visible:outline-none {place[
			placement
		]}"
		data-open={open}
		data-testid="reveal-button"
		onclick={() => void revealNotice.show(open)}
		{tabindex}
		title={label}
		type="button"
	>
		<FolderOpenIcon size={16} />
	</button>
{/if}
