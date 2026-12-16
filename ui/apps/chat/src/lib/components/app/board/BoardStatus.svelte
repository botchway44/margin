<script lang="ts">
	/**
	 * The board's status row: what the last save or export said, ONE button that follows the selection, and Try again after a failed save.
	 * Nothing selected: "Get feedback" (a card for the whole board). Shapes selected: "Ask about this shape" or "Ask about 3 shapes" (a card for them, with the comment popover).
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { REMOVALS_ON_LINE } from '#lib/utils/board/board-removals-words.ts';

	interface Props {
		/** how many shapes are selected on the board (0: none) */
		count: number;
		/** a text is being typed on the board: nothing can be asked about now */
		editing: boolean;
		onask: () => void;
		/** "Allow removals in this chat" is on for this chat: a line says so, with a button that asks again */
		removalsOn?: boolean;
		onaskagain?: () => void;
		onretry: () => void;
		ready: boolean;
		/** the board holds drawn things */
		shapes: number;
		saveFailed: boolean;
		status: string;
	}

	let { count, editing, onask, onaskagain, onretry, ready, removalsOn = false, saveFailed, shapes, status }: Props = $props();

	const label = $derived(
		count === 0
			? 'Get feedback'
			: count === 1
				? 'Ask about this shape'
				: `Ask about ${count} shapes`
	);
</script>

<div
	class="flex min-h-8 shrink-0 items-center gap-2 border-t border-border px-3 py-1 text-caption text-muted-foreground max-lg:min-h-11"
	data-testid="board-status"
>
	<span aria-live="polite" class="min-w-0 flex-1 truncate" role="status" title={status}
		>{status}</span
	>

	{#if removalsOn}
		<span class="shrink-0" data-testid="board-removals-on">{REMOVALS_ON_LINE} ·</span>

		<Button
			class="max-lg:min-h-11"
			data-testid="board-removals-ask-again"
			onclick={onaskagain}
			size="sm"
			variant="ghost">Ask again</Button
		>
	{/if}

	<Button
		class="max-lg:min-h-11"
		data-count={count}
		data-testid={count === 0 ? 'board-feedback' : 'board-ask'}
		disabled={!ready || shapes === 0 || editing}
		onclick={onask}
		size="sm"
		variant="outline">{label}</Button
	>

	{#if saveFailed}
		<Button
			class="max-lg:min-h-11"
			data-testid="board-retry"
			onclick={onretry}
			size="sm"
			variant="ghost">Try again</Button
		>
	{/if}
</div>
