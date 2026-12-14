<script lang="ts">
	/**
	 * The round numbered button beside a selected thing, at the right edge of the page (docs/plans/ask-look.md 3.1). Pressing it opens that card's comment;
	 * hovering it lights its mark and its card. 28 px, with a 44 px hit area. It is the only thing in the marks that takes a click.
	 */
	import { askStore } from '#lib/stores/ask.svelte.ts';

	interface Props {
		id: string;
		/** its place in the list; null for a selection not added yet (a speech icon would stand in; S8b) */
		n: number;
		/** where it sits, in pixels from the top of the frame */
		top: number;
		/** how many things are selected in all, for its name */
		of: number;
		/** a tool is on: the bubble stays where it is and cannot be reached */
		quiet?: boolean;
		onopen: (id: string) => void;
	}

	let { id, n, of, onopen, quiet = false, top }: Props = $props();
</script>

<button
	style:top="{top}px"
	aria-label="Comment on selected thing {n} of {of}"
	class="pointer-events-auto absolute right-1 flex size-7 items-center justify-center rounded-full border border-background bg-ask-bubble text-caption font-semibold text-white before:absolute before:-inset-2 before:content-[''] {quiet ? 'invisible' : ''}"
	data-bubble-n={n}
	data-bubble-of={id}
	data-testid="ask-bubble"
	onclick={() => onopen(id)}
	onpointerenter={() => (askStore.hovered = id)}
	onpointerleave={() => askStore.hovered === id && (askStore.hovered = null)}
	tabindex={quiet ? -1 : 0}
	type="button"
>
	{n}
</button>
