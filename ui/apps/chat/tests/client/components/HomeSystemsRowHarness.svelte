<script lang="ts">
	import * as Tooltip from '@ggml-org/llama-ui/ui/tooltip';
	import HomeSystemsRow from '#lib/components/app/home/HomeSystemsRow.svelte';
	import type { SystemsState } from '#lib/services/systems.service.ts';

	interface Props {
		systems: SystemsState | null;
		onrestart: (action: 'restart' | 'start') => void;
	}

	let { onrestart, systems }: Props = $props();
</script>

<Tooltip.Provider>
	<HomeSystemsRow onopen={() => undefined} {onrestart} {systems} />
</Tooltip.Provider>
