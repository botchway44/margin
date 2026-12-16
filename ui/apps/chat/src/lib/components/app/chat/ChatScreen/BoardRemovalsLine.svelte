<script lang="ts">
	/**
	 * The line above the message box while "Allow removals in this chat" is on for the open chat (docs/SECURITY.md, the whiteboard): it says so and has Ask again, which ends the
	 * grant. It lives in the chat, not in the Board tab, so it shows on a phone and with the Board tab closed. A status region, so a screen reader hears it appear.
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { boardRemovals } from '#lib/stores/board-removals.svelte.ts';
	import { REMOVALS_ON_LINE } from '#lib/utils/board/board-removals-words.ts';

	let { chat }: { chat: string | undefined } = $props();

	const on = $derived(chat !== undefined && boardRemovals.allowed(chat));
</script>

{#if on && chat}
	<div
		class="matte-float pointer-events-auto mx-auto mb-2 flex w-full max-w-3xl flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-3 py-1 text-body-sm"
		data-testid="board-removals-line"
		role="status"
	>
		<span data-testid="board-removals-on">{REMOVALS_ON_LINE}</span>

		<Button
			aria-label="Ask again before removing shapes"
			class="min-h-11 md:min-h-8"
			data-testid="board-removals-ask-again"
			onclick={() => boardRemovals.revoke(chat)}
			size="sm"
			variant="ghost">Ask again</Button
		>
	</div>
{/if}
