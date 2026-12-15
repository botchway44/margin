<script lang="ts">
	/**
	 * The pick row of the live browser's toolbar strip (docs/plans/pick-on-live-page.md 3): Margin's OWN field, not one drawn in the page (a key typed in a page's renderer is
	 * seen by the page's own listeners). It lives INSIDE the strip and has ONE fixed height for as long as the toolbar is open, so the page area is shortened once, when the
	 * toolbar opens, and never again per pick, Add, Cancel or bubble. Idle (nothing picked): one line that says how to pick, or what the button under the pointer or focus
	 * does (a tip above the toolbar would lie over the native page and be hidden), spoken politely to screen readers. With a pick waiting: the first words of what will be
	 * sent, and the comment field (empty is fine; Enter makes the card). After a bubble: that card's comment. It never sends anything to the model. Slice 2 moves the field
	 * into the native overlay popover.
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import CheckIcon from 'phosphor-svelte/lib/CheckIcon';
	import XIcon from 'phosphor-svelte/lib/XIcon';

	interface Props {
		/** idle: nothing picked; pending: a pick waits for its comment; editing: a card's comment */
		mode: 'idle' | 'pending' | 'editing';
		/** the line shown while idle (how to pick, or the tip of the button under the pointer) */
		hint?: string;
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

	let { hint = '', label = '', mode, oncancel, oninput, onsubmit, preview = '', value }: Props = $props();
	let field = $state<HTMLInputElement>();

	$effect(() => {
		field?.focus();
	});

	function onkeydown(event: KeyboardEvent) {
		// idle: Escape is the toolbar's (it stops picking)
		if (mode === 'idle') return;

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
<div aria-label="Pick sections" class="flex h-18 flex-col justify-center gap-1 px-2 max-lg:h-20" data-pick-mode={mode} data-testid="ask-pick-bar" {onkeydown} role="group">
	{#if mode === 'idle'}
		<p class="truncate text-center text-caption text-muted-foreground" data-testid="ask-pick-hint" role="status" title={hint}>{hint}</p>
	{:else}
		<p class="h-5 truncate text-caption text-muted-foreground" data-testid="ask-pick-preview" title={preview}>{mode === 'pending' ? preview : ''}</p>

		<div class="flex items-center gap-2">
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
	{/if}
</div>
