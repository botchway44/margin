<script lang="ts">
	import { AlertTriangle } from '@lucide/svelte';

	/** True for a summary writer that sends text off this Mac (Claude, Codex); nothing is shown for the local model. */
	interface Props {
		leavesMachine: boolean;
		class?: string;
	}

	let { class: className = '', leavesMachine }: Props = $props();
</script>

{#if leavesMachine}
	<span
		data-testid="badge-off-mac"
		class={[
			'inline-flex items-center gap-1 rounded-md bg-destructive/10 px-1.5 py-0.5 text-caption font-medium text-destructive',
			className
		]}
	>
		<AlertTriangle class="size-icon-xs" aria-hidden="true" />

		sends text off this Mac
	</span>
{/if}
