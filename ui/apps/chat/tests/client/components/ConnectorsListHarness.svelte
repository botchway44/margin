<script lang="ts">
	import * as Tooltip from '@ggml-org/llama-ui/ui/tooltip';
	import ConnectorsList from '#lib/components/app/connectors/ConnectorsList.svelte';
</script>

<Tooltip.Provider>
	<ConnectorsList />
</Tooltip.Provider>
