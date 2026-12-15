<script lang="ts">
	// One status row for a reply that is waiting on the server: loading the
	// model, waiting for it, reading the prompt. It has the same box as a trace
	// row, so the row that comes next takes its place without moving what is
	// below. A clock follows the words once the wait passes two seconds; a
	// screen reader hears the words only, so it speaks on a change of state
	// and never every second.

	import { REPLY_STATUS_CLOCK_DELAY_MS } from '#lib/constants/index.ts';
	import { useNow } from '#lib/hooks/use-now.svelte.ts';
	import { formatElapsedTime, type ReplyStatusKind } from '#lib/utils/index.ts';

	interface Props {
		/** The line without seconds. */
		words: string;
		/** What the reply is waiting on, for tests and styling hooks. */
		kind?: ReplyStatusKind;
		/** When this wait began (ms since epoch), or null for no clock. */
		since?: number | null;
	}

	let { kind = 'waiting', since = null, words }: Props = $props();

	const now = useNow(() => since !== null);

	const waitedMs = $derived(since === null ? 0 : Math.max(0, now.current - since));
	const showsClock = $derived(since !== null && waitedMs >= REPLY_STATUS_CLOCK_DELAY_MS);
</script>

<div
	class="py-1.5 text-body-sm leading-5 tabular-nums"
	data-seconds={Math.floor(waitedMs / 1000)}
	data-state={kind}
	data-testid="reply-status"
>
	<span aria-hidden="true">
		<span class="shimmer-text font-medium">{words}</span>

		{#if showsClock}
			<span class="font-normal text-muted-foreground">· {formatElapsedTime(waitedMs)}</span>
		{/if}
	</span>

	<span aria-live="polite" class="sr-only" role="status">{words}</span>
</div>
