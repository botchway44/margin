<script lang="ts" module>
	export type DotState = 'running' | 'working' | 'starting' | 'down' | 'stopped' | 'attention';

	/** Shape AND colour, never colour alone: solid GREEN = running/ready/on, pulsing green = working right now, pulsing grey = starting, red = down, hollow ring = stopped on purpose, solid brand = needs a look. */
	export const DOT_CLASS: Record<DotState, string> = {
		attention: 'bg-primary',
		down: 'bg-destructive',
		running: 'bg-emerald-500',
		starting: 'bg-muted-foreground motion-safe:animate-pulse',
		stopped: 'border border-muted-foreground bg-transparent',
	working: 'bg-emerald-500 motion-safe:animate-pulse'
	};
</script>

<script lang="ts">
	/**
	 * THE one status dot. Used by the shared status pill (StatusActions, so every card) and by Home's compact Systems row. It is decoration:
	 * the words beside it (the pill text, "Model stopped") are what is read out, so it is hidden from screen readers.
	 * tests/unit/status-actions-guard.test.ts lists its users.
	 */
	interface Props {
		state: DotState;
	}

	let { state }: Props = $props();
</script>

<span aria-hidden="true" class="inline-block size-2 shrink-0 rounded-full {DOT_CLASS[state]}" data-state={state} data-testid="status-dot"></span>
