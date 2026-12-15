<script lang="ts">
	/** Settings > Tools: whether the live browser shows where the model clicks. One switch; the desktop app keeps it. */
	import { Checkbox } from '@ggml-org/llama-ui/ui/checkbox';
	import { agentPointerAvailable, getAgentPointer, setAgentPointer } from '#lib/services/agent-pointer.service.ts';
	import { onMount } from 'svelte';

	const available = agentPointerAvailable();
	let show = $state(true);

	onMount(async () => {
		if (available) show = await getAgentPointer().catch(() => true);
	});

	async function change(on: boolean) {
		show = on; // the box answers at once; the app's answer settles it
		show = await setAgentPointer(on).catch(() => !on);
	}
</script>

{#if available}
	<label class="flex items-start gap-2 rounded-lg bg-muted/50 px-3 py-2 text-body-sm" data-testid="agent-pointer-setting">
		<Checkbox checked={show} class="mt-0.5" onCheckedChange={(on) => void change(on === true)} />

		<span>
			Show the agent's pointer in the browser
			<span class="block text-caption text-muted-foreground">A small arrow moves to where the agent clicks, so you can follow along. It is never part of the page or its screenshots.</span>
		</span>
	</label>
{/if}
