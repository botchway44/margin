<script lang="ts">
	/**
	 * The notes: one row per mark, a number, ONE field for what to say about it, and one short grey line (read-only) of the text under it. The
	 * sheet's only job is notes, so the field is not inside a list of other things. This list is also the text version of the picture for
	 * a screen reader and the keyboard path: a mark is a focusable row, arrow keys move it, Delete removes it (docs/plans/annotate.md 8.1).
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { ANNOTATE_KIND_LABEL } from '#lib/constants/annotate.constants.ts';
	import { type Mark, MAX_NOTE, numbered } from '#lib/utils/annotate/model.ts';
	import PlusIcon from 'phosphor-svelte/lib/PlusIcon';
	import TrashIcon from 'phosphor-svelte/lib/TrashIcon';

	interface Props {
		marks: Mark[];
		selectedId: string | null;
		/** a mark whose field should take focus (just made) */
		focusId: string | null;
		onselect: (id: string) => void;
		onnote: (id: string, note: string) => void;
		ondelete: (id: string) => void;
		onmove: (id: string, dx: number, dy: number) => void;
		onadd: () => void;
		/** the field took the cursor */
		onfocused: () => void;
		/** a file with pages: each row says its page */
		paged?: boolean;
	}

	let { focusId, marks, onadd, ondelete, onfocused, onmove, onnote, onselect, paged = false, selectedId }: Props = $props();
	const rows = $derived(numbered(marks));
	let fields = $state<Record<string, HTMLInputElement | undefined>>({});

	$effect(() => {
		const id = focusId;
		const field = id ? fields[id] : undefined;

		// the field may not exist yet (the first mark opens the sheet): this runs again when it does
		if (id && field) {
			// after the press that made the mark has finished: the browser moves focus to the picture on mouse down
			setTimeout(() => {
				field.focus();
				onfocused();
			}, 60);
		}
	});

	function key(e: KeyboardEvent, id: string) {
		// keys on the row itself (not while typing in its field)
		if (e.target !== e.currentTarget) return;

		const step = e.shiftKey ? 0.05 : 0.01;
		const dirs: Record<string, [number, number]> = {
			ArrowDown: [0, step],
			ArrowLeft: [-step, 0],
			ArrowRight: [step, 0],
			ArrowUp: [0, -step]
		};

		if (dirs[e.key]) {
			e.preventDefault();
			onmove(id, dirs[e.key][0], dirs[e.key][1]);
		} else if (e.key === 'Delete' || e.key === 'Backspace') {
			e.preventDefault();
			ondelete(id);
		}
	}
</script>

<div class="flex min-h-0 flex-1 flex-col" data-testid="markup-notes">
	<ul
		aria-label="Notes, one per mark"
		class="min-h-0 flex-1 space-y-2 overflow-y-auto p-3"
		role="listbox"
	>
		{#each rows as { mark, n }, i (mark.id)}
			<li
				aria-selected={selectedId === mark.id}
				class="flex items-start gap-2 rounded-xl border p-2 {selectedId === mark.id
					? 'border-primary bg-muted'
					: 'border-border bg-background'}"
				data-testid="markup-note-row"
				onclick={() => onselect(mark.id)}
				onkeydown={(e) => key(e, mark.id)}
				role="option"
				tabindex="0"
			>
				<span
					aria-hidden="true"
					class="mt-1.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-caption font-semibold text-primary-foreground"
					>{n ?? 'T'}</span
				>

				<div class="min-w-0 flex-1">
					<input
						bind:this={fields[mark.id]}
						aria-label={mark.kind === 'text'
							? 'Text on the picture'
							: `Note for mark ${n} (${ANNOTATE_KIND_LABEL[mark.kind]})`}
						class="min-h-11 w-full rounded-lg border border-input bg-background px-3 text-body-sm"
						data-testid="markup-note-input-{i}"
						maxlength={MAX_NOTE}
						onfocus={() => onselect(mark.id)}
						oninput={(e) => onnote(mark.id, e.currentTarget.value)}
						placeholder={mark.kind === 'text'
							? 'Type the words to show on the picture'
							: 'What about this?'}
						value={mark.note}
					/>

					{#if paged}
						<p class="mt-1 text-caption text-muted-foreground" data-testid="markup-note-page-{i}">
							Page {mark.page}
						</p>
					{/if}

					{#if mark.covered}
						<p class="mt-1 truncate text-caption text-muted-foreground">
							Text under it: {mark.covered}
						</p>
					{/if}
				</div>

				<Button
					aria-label="Delete mark {n ?? 'text'}"
					class="min-h-11 min-w-11"
					data-testid="markup-note-delete-{i}"
					onclick={(e) => {
						e.stopPropagation();
						ondelete(mark.id);
					}}
					size="sm"
					variant="ghost"><TrashIcon size={18} /></Button
				>
			</li>
		{/each}
	</ul>

	<div class="border-t border-border p-3">
		<Button
			class="min-h-11 w-full gap-1.5"
			data-testid="markup-add-whole"
			onclick={onadd}
			size="sm"
			variant="secondary"><PlusIcon size={16} />Add a note for the whole {paged ? 'page' : 'picture'}</Button
		>
	</div>
</div>
