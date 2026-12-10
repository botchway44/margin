<script lang="ts">
	/**
	 * Notes on a text, markdown or code file (docs/plans/annotate.md 5.4, 8.1). Nothing is drawn: the person selects words (mouse, or the keyboard
	 * path below) and presses Add note; each note keeps its lines and the file's own words, shown in the tray. Send puts the notes (and the
	 * quoted words, as data) in the chat's message box; the model is not called. The file's text sits in ONE part (`data-note-part`) so the ONE
	 * shared selection helper reads it (utils/selection/text-range.ts).
	 *
	 * Keyboard only: Tab to the text, Up and Down move the line cursor, Shift+Up and Shift+Down select whole lines, Enter (or Cmd+Shift+N) adds the
	 * note and moves the cursor to its field, Esc comes back to the text.
	 */
	import SelectionBar from '#lib/components/app/selection/SelectionBar.svelte';
	import TextMarkTray from '#lib/components/app/annotate/TextMarkTray.svelte';
	import { page } from '$app/state';
	import { describeError } from '#lib/services/store-error.ts';
	import { textNotesStore } from '#lib/stores/text-notes.svelte.ts';
	import { composeTextMessage } from '#lib/utils/annotate/compose.ts';
	import { deliver } from '#lib/utils/annotate/send.ts';
	import { addTextNote, removeTextNote, setTextNote, TEXT_MAX_NOTES } from '#lib/utils/annotate/text-notes.ts';
	import { type NoteRange, noteRangeFromSelection } from '#lib/utils/selection/text-range.ts';
	import { toast } from 'svelte-sonner';

	interface Props {
		/** the file's path in Margin: names the part and keys the kept notes */
		path: string;
		name: string;
		text: string;
	}

	let { name, path, text }: Props = $props();
	let view = $state<HTMLElement>();
	let focusId = $state<string | null>(null);
	let sending = $state(false);
	let cursor = $state<number | null>(null);
	let anchor = 0;

	const lines = $derived(text.split('\n'));
	const notes = $derived(textNotesStore.of(path));
	// which note numbers sit on which lines: a noted line is tinted AND the first line of each note carries its number (two notes can start on one line)
	const marks = $derived.by(() => {
		const out = new Map<number, { badges: number[] }>();

		notes.forEach((n, i) => {
			for (let l = n.lineStart; l <= n.lineEnd; l++) if (!out.has(l)) out.set(l, { badges: [] });

			out.get(n.lineStart)?.badges.push(i + 1);
		});

		return out;
	});

	function add(range: NoteRange) {
		if (notes.length >= TEXT_MAX_NOTES) {
			toast.info(`That is the most notes on one file (${TEXT_MAX_NOTES}). Send these first.`);

			return;
		}

		const id = crypto.randomUUID();

		textNotesStore.set(path, addTextNote(notes, { end: range.end, id, quoted: range.quoted, start: range.start, text }));
		focusId = id;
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

			const found = noteRangeFromSelection(window.getSelection());

			if (!found.ok) selectLines(cursor, cursor);

			const again = noteRangeFromSelection(window.getSelection());

			if (again.ok) {
				window.getSelection()?.removeAllRanges();
				add(again.range);
			}
		}
	}

	async function send() {
		if (notes.length === 0 || sending) return;

		sending = true;

		try {
			const message = composeTextMessage({ kindLabel: 'a file in Margin', notes, source: path, title: name });

			await deliver(page.params.id, message, []);
			textNotesStore.set(path, []);
			focusId = null;
		} catch (error) {
			toast.error(`Could not send the notes: ${describeError(error)} They are still here.`);
		} finally {
			sending = false;
		}
	}
</script>

<SelectionBar mode="note" onnote={add} />

<div class="flex h-full min-h-0 flex-col" data-testid="textmark">
	<div class="min-h-0 flex-1 overflow-auto">
		<!-- the file's text is one part: lines are blocks whose text ends in the newline, so the part's text is the file, character for character -->
		<pre
			bind:this={view}
			class="textmark min-h-full p-3 font-mono text-caption leading-relaxed whitespace-pre-wrap outline-none focus-visible:ring-2 focus-visible:ring-ring"
			aria-label="The text of {name}. Up and Down move between lines, Shift with them selects lines, Enter adds a note."
			data-note-part={path}
			data-testid="textmark-view"
			{onkeydown}
			onblur={() => (cursor = null)}
			role="group"
			tabindex="0">{#each lines as line, i (i)}<span
					class="textmark-line"
					class:textmark-cursor={cursor === i}
					class:textmark-tinted={marks.has(i + 1)}
					data-badge={marks.get(i + 1)?.badges.join(',') || undefined}
					data-line={i}
					data-n={i + 1}>{i < lines.length - 1 ? `${line}\n` : line}</span>{/each}</pre>
	</div>

	{#if notes.length > 0}
		<TextMarkTray
			{focusId}
			{notes}
			onchange={(id, note) => textNotesStore.set(path, setTextNote(notes, id, note))}
			onescape={() => view?.focus()}
			onremove={(id) => textNotesStore.set(path, removeTextNote(notes, id))}
			onsend={send}
			{sending}
		/>
	{/if}
</div>

<style>
	.textmark-line {
		display: block;
		position: relative;
		padding-left: 2.75rem;
		padding-right: 2.25rem;
	}

	/* the line number: generated content, so it is never part of a selection or of the file's text */
	.textmark-line::before {
		content: attr(data-n);
		position: absolute;
		left: 0;
		width: 2rem;
		text-align: right;
		color: var(--color-muted-foreground);
		user-select: none;
		opacity: 0.7;
	}

	.textmark-tinted {
		background: color-mix(in oklab, var(--color-primary) 14%, transparent);
	}

	/* the number badge of a note sits on its first line: colour AND shape */
	.textmark-line[data-badge]::after {
		content: attr(data-badge);
		position: absolute;
		right: 0.25rem;
		top: 0.1rem;
		display: flex;
		align-items: center;
		justify-content: center;
		min-width: 1.25rem;
		height: 1.25rem;
		padding: 0 0.3rem;
		border-radius: 9999px;
		background: var(--color-primary);
		color: var(--color-primary-foreground);
		font-size: 0.7rem;
		font-weight: 600;
		user-select: none;
	}

	.textmark-cursor {
		box-shadow: inset 2px 0 0 var(--color-primary);
	}
</style>
