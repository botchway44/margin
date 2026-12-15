<script lang="ts">
	/**
	 * The comment strip under the live page (docs/plans/pick-on-live-page.md 3): Margin's OWN field, not one drawn in the page (a key typed in a page's renderer is seen by
	 * the page's own listeners). It exists ONLY while there is something to comment on: with a pick waiting it asks for the comment (empty is fine) and Enter makes the card;
	 * after a bubble it edits that card's comment. With nothing picked there is no bar at all (the toolbar's X stops picking, Esc too, the hint is Select's tip). It never
	 * sends anything to the model. Slice 2 moves this field into the native overlay popover.
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import CheckIcon from 'phosphor-svelte/lib/CheckIcon';
	import XIcon from 'phosphor-svelte/lib/XIcon';

	interface Props {
		/** pending: a pick waits for its comment; editing: a card's comment */
		mode: 'pending' | 'editing';
		/** what is picked (kind and a few words) or the card's number */
		label?: string;
		/** the first words of what will be sent, so the person sees them before they go */
		preview?: string;
		value: string;
		onsubmit: () => void;
		/** Escape or Cancel: drops the pending pick, or closes the edit */
		oncancel: () => void;
		oninput: (value: string) => void;
	}

	let { label = '', mode, oncancel, oninput, onsubmit, preview = '', value }: Props = $props();
	let field = $state<HTMLInputElement>();

	$effect(() => {
		void mode;
		field?.focus();
	});

	function onkeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();

			oncancel();
		}

		if (event.key === 'Enter') {
			event.preventDefault();
			onsubmit();
		}
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div aria-label="Pick sections" class="flex min-h-12 flex-wrap items-center gap-x-2 gap-y-1 border-t border-border bg-background px-2 py-1.5" data-pick-mode={mode} data-testid="ask-pick-bar" {onkeydown} role="group">
	{#if mode === 'pending' && preview}
		<p class="w-full basis-full truncate text-caption text-muted-foreground" data-testid="ask-pick-preview" title={preview}>{preview}</p>
	{/if}

		<span class="max-w-40 shrink-0 truncate rounded-md bg-muted px-2 py-1 text-caption text-muted-foreground" data-testid="ask-pick-label">{label}</span>

		<input
			bind:this={field}
			aria-label="Describe a change or ask a question"
			class="min-h-9 min-w-0 flex-1 rounded-lg border border-border bg-background px-2.5 text-body-sm outline-none focus-visible:ring-2 focus-visible:ring-ring max-lg:min-h-11"
			data-testid="ask-pick-input"
			maxlength={1000}
			oninput={(event) => oninput(event.currentTarget.value)}
			placeholder="Describe a change or ask a question…"
			{value}
		/>

		<Button aria-label={mode === 'pending' ? 'Add this to the chat' : 'Done with this comment'} class="size-9 shrink-0 rounded-full p-0 max-lg:size-11" data-testid="ask-pick-add" onclick={onsubmit} variant="default"><CheckIcon aria-hidden="true" size={16} /></Button>

	<Button class="min-h-9 shrink-0 gap-1.5 px-2 text-body-sm max-lg:min-h-11" data-testid="ask-pick-done" onclick={oncancel} size="sm" variant="ghost"><XIcon aria-hidden="true" size={14} />Cancel</Button>
</div>
