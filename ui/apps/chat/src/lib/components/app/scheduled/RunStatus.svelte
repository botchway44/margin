<script lang="ts">
	/**
	 * THE run status pill: a dot (colour and shape) and a plain word, from `runStatusInfo`. Used by the task's History, the Runs rail
	 * and Updates, so every list says the same thing about a run. A run still going shows a pulsing green dot and "Running".
	 */
	import Hint from '#lib/components/app/misc/Hint.svelte';
	import StatusDot from '#lib/components/app/misc/StatusDot.svelte';
	import { runStatusInfo } from '#lib/utils/run-status.ts';

	let { status, testid = 'run-status' }: { status: string | null | undefined; testid?: string } = $props();

	const info = $derived(runStatusInfo(status));
</script>

<Hint class="inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-caption {info.failed ? 'bg-destructive/10 text-destructive' : 'bg-muted text-foreground'}" {testid} text={info.hint}>
	<StatusDot state={info.state} />{info.label}
</Hint>
