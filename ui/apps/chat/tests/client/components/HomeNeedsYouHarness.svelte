<script lang="ts">
	import * as Tooltip from '@ggml-org/llama-ui/ui/tooltip';
	import HomeNeedsYou from '#lib/components/app/home/HomeNeedsYou.svelte';
	import type { NeedsListing, UpdateItem } from '#lib/services/updates.service.ts';

	interface Props {
		needs: NeedsListing | null;
		onopen: (item: UpdateItem) => void;
		onchanged: () => void;
		onfail: (text: string) => void;
		onmore: () => void;
	}

	let { needs, onchanged, onfail, onmore, onopen }: Props = $props();
</script>

<Tooltip.Provider>
	<HomeNeedsYou {needs} {onchanged} {onfail} {onmore} {onopen} />
</Tooltip.Provider>
