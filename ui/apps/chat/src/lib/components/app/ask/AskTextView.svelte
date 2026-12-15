<script lang="ts">
	/**
	 * A text, markdown or code file in the side panel, where selected words become cards in the chat (docs/plans/select-and-ask.md 3.3, 3.7). Nothing is
	 * drawn here: the person selects words (mouse, or the keyboard path below) and the pill, or Shift+Cmd+A, opens the small comment popover under them (Enter there adds the card to the chat). The file's
	 * text sits in ONE part (`data-ask-part`) so the ONE shared selection helper reads it (utils/selection/text-range.ts). Each selected thing from this
	 * file keeps its mark: one dashed blue box per line of the words and a numbered bubble at the right edge (AskWordMarks, drawn beside the part, never in
	 * it, so the text and its offsets stay exactly the file's).
	 *
	 * Keyboard only: Tab to the text, Up and Down move the line cursor, Shift+Up and Shift+Down select whole lines, Enter (or Shift+Cmd+A) asks about them.
	 */
	import AskWordMarks from '#lib/components/app/ask/AskWordMarks.svelte';
	import { askAboutSelection } from '#lib/services/ask.service.ts';
	import { askStore } from '#lib/stores/ask.svelte.ts';
	import { askTarget, chatIdOnPage } from '#lib/utils/ask/target.ts';
	import { stripInvisible } from '#lib/utils/pins-block.ts';
	import { page } from '$app/state';

	interface Props {
		/** the file's path in Margin: names the part */
		path: string;
		name: string;
		text: string;
		/** `${modified}:${size}` when drawn, to say "changed since" at Send */
		version?: string;
	}

	let { name, path, text, version }: Props = $props();
	let view = $state<HTMLElement>();
	let frame = $state<HTMLElement>();
	let cursor = $state<number | null>(null);
	let anchor = 0;

	const lines = $derived(text.split('\n'));
	// the character offset where each line starts (a line's text ends in its newline, so the part's text is the file, character for character)
	const starts = $derived.by(() => {
		const out: number[] = [];

		let at = 0;

		for (const line of lines) {
			out.push(at);
			at += line.length + 1;
		}

		return out;
	});
	const key = $derived(askTarget(chatIdOnPage(page.route.id, page.params.id)).key);
	const marks = $derived(
		askStore
			.items(key)
			.map((item, i) => ({ item, n: i + 1 }))
			.filter(({ item }) => item.source.from === 'file' && item.source.where === path && still(item.at.start, item.at.end, item.quote, item.cut))
	);
	/** True while the words are still where they were selected (the file was drawn again, or changed: the marker is hidden, the card stays). */
	function still(start: number | undefined, end: number | undefined, quote: string | undefined, cut: boolean | undefined): boolean {
		if (start === undefined || end === undefined || !quote) return false;

		const now = stripInvisible(text.slice(start, end)).trim();

		return cut ? now.startsWith(quote) : now === quote;
	}

	/** The line (0-based) a character offset is on. */
	function lineOf(offset: number): number {
		let low = 0;
		let high = starts.length - 1;

		while (low < high) {
			const mid = (low + high + 1) >> 1;

			if (starts[mid] <= offset) low = mid;
			else high = mid - 1;
		}

		return low;
	}

	function rangeOf(start: number, end: number): Range | null {
		const from = view?.querySelector(`[data-line="${lineOf(start)}"]`)?.firstChild;
		const to = view?.querySelector(`[data-line="${lineOf(Math.max(start, end - 1))}"]`)?.firstChild;

		if (!from || !to) return null;

		const range = document.createRange();

		range.setStart(from, Math.min(start - starts[lineOf(start)], from.textContent?.length ?? 0));
		range.setEnd(to, Math.min(end - starts[lineOf(Math.max(start, end - 1))], to.textContent?.length ?? 0));

		return range;
	}

	function selectLines(from: number, to: number) {
		const first = view?.querySelector(`[data-line="${Math.min(from, to)}"]`);
		const last = view?.querySelector(`[data-line="${Math.max(from, to)}"]`);

		if (!first?.firstChild || !last?.firstChild) return;

		const selection = window.getSelection();
		const end = last.firstChild.textContent ?? '';

		selection?.setBaseAndExtent(first.firstChild, 0, last.firstChild, end.endsWith('\n') ? end.length - 1 : end.length);
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.metaKey || e.ctrlKey || e.altKey) return;

		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();

			const next = Math.min(lines.length - 1, Math.max(0, (cursor ?? (e.key === 'ArrowDown' ? -1 : lines.length)) + (e.key === 'ArrowDown' ? 1 : -1)));

			if (!e.shiftKey || cursor === null) anchor = next;

			cursor = next;
			view?.querySelector(`[data-line="${next}"]`)?.scrollIntoView({ block: 'nearest' });

			if (e.shiftKey) selectLines(anchor, next);
			else window.getSelection()?.removeAllRanges();

			return;
		}

		if (e.key === 'Enter' && cursor !== null) {
			e.preventDefault();

			if (window.getSelection()?.isCollapsed !== false) selectLines(cursor, cursor);

			askAboutSelection();
		}
	}

</script>

<div class="flex h-full min-h-0 flex-col" data-testid="asktext">
	<div class="min-h-0 flex-1 overflow-auto">
		<div bind:this={frame} class="relative min-h-full">
		<!-- the file's text is one part: lines are blocks whose text ends in the newline, so the part's text is the file, character for character -->
		<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
		<pre
			bind:this={view}
			aria-label="The text of {name}. Up and Down move between lines, Shift with them selects lines, Enter asks about them."
			class="asktext min-h-full p-3 font-mono text-caption leading-relaxed whitespace-pre-wrap outline-none focus-visible:ring-2 focus-visible:ring-ring"
			data-ask-from="file"
			data-ask-part={path}
			data-ask-title={name}
			data-ask-version={version}
			data-ask-where={path}
			data-testid="asktext-view"
			onblur={() => (cursor = null)}
			{onkeydown}
			role="group"
			tabindex="0">{#each lines as line, i (i)}<span
					class:asktext-cursor={cursor === i}
					class="asktext-line"
					data-line={i}
					data-n={i + 1}>{i < lines.length - 1 ? `${line}\n` : line}</span>{/each}</pre>

			<AskWordMarks {frame} items={marks} rangeFor={(item) => rangeOf(item.at.start ?? 0, item.at.end ?? 0)} />
		</div>
	</div>
</div>

<style>
	.asktext-line {
		display: block;
		position: relative;
		padding-left: 2.75rem;
		padding-right: 2.25rem;
	}

	/* the line number: generated content, so it is never part of a selection or of the file's text */
	.asktext-line::before {
		content: attr(data-n);
		position: absolute;
		left: 0;
		width: 2rem;
		text-align: right;
		color: var(--color-muted-foreground);
		user-select: none;
		opacity: 0.7;
	}

	.asktext-cursor {
		box-shadow: inset 2px 0 0 var(--color-primary);
	}
</style>
