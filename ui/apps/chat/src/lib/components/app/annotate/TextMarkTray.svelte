<script lang="ts">
	/**
	 * The notes on one text file (docs/plans/annotate.md 5.4, 8.1): shown only after the first note exists. A row is a number, the note field and one
	 * short grey line (the lines and the start of the quoted words, read-only). The tray's only job is notes, so its text fields are plain (not a
	 * form inside a list of other things). Send is always visible and 44px.
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { ANNOTATE_MAX_NOTE } from '#lib/constants/annotate.constants.ts';
	import type { TextNote } from '#lib/utils/annotate/text-notes.ts';
	import PaperPlaneTiltIcon from 'phosphor-svelte/lib/PaperPlaneTiltIcon';
	import XIcon from 'phosphor-svelte/lib/XIcon';

	interface Props {
		notes: TextNote[];
		sending: boolean;
		/** the note whose field takes the cursor (the one just added) */
		focusId: string | null;
		onchange: (id: string, note: string) => void;
		onremove: (id: string) => void;
		onsend: () => void;
		/** Esc in a field: back to the text */
		onescape: () => void;
	}

	let { focusId, notes, onchange, onescape, onremove, onsend, sending }: Props = $props();
	let list = $state<HTMLElement>();

	$effect(() => {
		if (!focusId) return;

		list?.querySelector<HTMLInputElement>(`[data-note-id="${CSS.escape(focusId)}"]`)?.focus();
	});

	const span = (n: TextNote) => (n.lineStart === n.lineEnd ? `line ${n.lineStart}` : `lines ${n.lineStart}-${n.lineEnd}`);
</script>

<section aria-label="Notes on this file" class="flex max-h-[45%] min-h-0 shrink-0 flex-col border-t border-border bg-background" data-testid="textmark-tray">
	<div class="flex items-center justify-between px-3 pt-2 text-body-sm font-medium">
		<span data-testid="textmark-count">Notes ({notes.length})</span>
	</div>

	<ol bind:this={list} class="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-2">
		{#each notes as n, i (n.id)}
			<li class="flex items-start gap-2" data-testid="textmark-note">
				<span aria-hidden="true" class="mt-1.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-caption font-semibold text-primary-foreground">{i + 1}</span>

				<div class="min-w-0 flex-1">
					<input
						aria-label="Note {i + 1}, {span(n)}"
						class="h-11 w-full rounded-md border border-input bg-background px-2 text-body-sm"
						data-note-id={n.id}
						data-testid="textmark-input"
						maxlength={ANNOTATE_MAX_NOTE}
						oninput={(e) => onchange(n.id, e.currentTarget.value)}
						onkeydown={(e) => {
							if (e.key === 'Escape') {
								e.preventDefault();
								e.stopPropagation();
								onescape();
							}
						}}
						placeholder="What about these words?"
						value={n.note}
					/>

					<p class="truncate text-caption text-muted-foreground" data-testid="textmark-quote">{span(n)}: {n.quoted}</p>
				</div>

				<Button aria-label="Remove note {i + 1}" class="size-11 shrink-0" data-testid="textmark-remove" onclick={() => onremove(n.id)} size="icon" variant="ghost">
					<XIcon size={16} />
				</Button>
			</li>
		{/each}
	</ol>

	<div class="border-t border-border p-2">
		<Button class="min-h-11 w-full gap-2" data-testid="textmark-send" disabled={sending || notes.length === 0} onclick={onsend}>
			<PaperPlaneTiltIcon aria-hidden="true" size={16} />Send to the model
		</Button>
	</div>
</section>
