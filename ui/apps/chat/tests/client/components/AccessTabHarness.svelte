<script lang="ts">
	import AccessTab from '#lib/components/app/scheduled/AccessTab.svelte';
	import type { ConnectorInfo, Grant } from '#lib/utils/connectors.ts';

	let { connectors, initial = [], loaded = true, error = '', onretry = () => {} }: { connectors: ConnectorInfo[]; initial?: Grant[]; loaded?: boolean; error?: string; onretry?: () => void } = $props();

	// the harness holds the draft the way the Edit dialog does, and shows it so the test can read it
	let access = $state<Grant[]>([]);

	$effect.pre(() => {
		access = initial;
	});
</script>

<AccessTab bind:access {connectors} {error} {loaded} {onretry} />

<pre data-testid="draft">{JSON.stringify(access)}</pre>
