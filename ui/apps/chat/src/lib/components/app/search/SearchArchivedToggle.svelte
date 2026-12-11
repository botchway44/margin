<script lang="ts">
	/** The filed-away chats a query matched, one tap away. Dialog and phone page alike. */
	import { Archive } from '@lucide/svelte';
	import { ICON_CLASS_DEFAULT } from '#lib/constants/index.ts';

	interface Props {
		count: number;
		onToggle: () => void;
		shown: boolean;
	}

	let { count, onToggle, shown }: Props = $props();
</script>

<button
	class="text-muted-foreground hover:text-foreground flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-body-sm transition-colors max-md:min-h-12 max-md:rounded-xl max-md:py-3"
	data-testid="search-archived-toggle"
	onclick={onToggle}
	type="button"
>
	<Archive class="{ICON_CLASS_DEFAULT} shrink-0" />

	<span class="min-w-0 flex-1 truncate">{shown ? 'Hide archived' : `Show ${count} archived`}</span>
</button>
