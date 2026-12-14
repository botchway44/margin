<script lang="ts">
	/**
	 * The words of a Word file as a page (docs/plans/select-and-ask.md 3.3, 3.7, S5). Every paragraph is a plain text node: nothing from the file is ever made
	 * into HTML, so there is no script, no style, no picture, no live link and no handler to run. The whole page is ONE part (`data-ask-part`), a paragraph to a
	 * line, so the ONE shared selection helper reads it (utils/selection/text-range.ts) and the offsets equal the part's own text. A paragraph's number is
	 * generated content (never part of a selection); a selected thing keeps its number on the words: a tint (the CSS Custom Highlight API) and a badge on the
	 * paragraph where it ends.
	 *
	 * Keyboard only: Tab to the page, Up and Down move the paragraph cursor, Shift+Up and Shift+Down select whole paragraphs, Enter (or Shift+Cmd+A) asks.
	 */
	import { askAboutSelection } from '#lib/services/ask.service.ts';
	import { askStore } from '#lib/stores/ask.svelte.ts';
	import { rangeAtOffsets } from '#lib/utils/ask/offset-range.ts';
	import { askTarget, chatIdOnPage } from '#lib/utils/ask/target.ts';
	import type { DocxDoc, DocxPara } from '#lib/utils/docx/parse.ts';
	import { stripInvisible } from '#lib/utils/pins-block.ts';
	import { page } from '$app/state';
	import { onDestroy } from 'svelte';
	import { SvelteMap, SvelteSet } from 'svelte/reactivity';

	interface Props {
		doc: DocxDoc;
		/** the file's path in Margin: names the part */
		path: string;
		name: string;
		/** `${modified}:${size}` when drawn, to say "changed since" at Send */
		version?: string;
	}

	let { doc, name, path, version }: Props = $props();
	let view = $state<HTMLElement>();
	let cursor = $state<number | null>(null);
	let anchor = 0;

	const paragraphs = $derived(doc.paragraphs);
	// the part's text: each paragraph and the newline that ends it
	const text = $derived(paragraphs.map((p) => `${p.text}\n`).join(''));
	const starts = $derived.by(() => {
		const out: number[] = [];

		let at = 0;

		for (const p of paragraphs) {
			out.push(at);
			at += p.text.length + 1;
		}

		return out;
	});
	const key = $derived(askTarget(chatIdOnPage(page.route.id, page.params.id)).key);
	const marks = $derived(
		askStore
			.items(key)
			.map((item, i) => ({ item, n: i + 1 }))
			.filter(
				({ item }) =>
					item.source.from === 'docx' &&
					item.source.where === path &&
					still(item.at.start, item.at.end, item.quote, item.cut)
			)
	);
	// where each number sits: the paragraph a selection ends in carries its badge
	const badges = $derived.by(() => {
		const out = new SvelteMap<number, number[]>();

		for (const { item, n } of marks) {
			const at = indexOf(Math.max(item.at.start ?? 0, (item.at.end ?? 1) - 1)) + 1;

			out.set(at, [...(out.get(at) ?? []), n]);
		}

		return out;
	});
	const highlights = typeof CSS !== 'undefined' && 'highlights' in CSS;
	// no Highlight API: the paragraphs of a selection are tinted instead
	const tinted = $derived.by(() => {
		const out = new SvelteSet<number>();

		if (highlights) return out;

		for (const { item } of marks)
			for (
				let n = indexOf(item.at.start ?? 0) + 1;
				n <= indexOf(Math.max(item.at.start ?? 0, (item.at.end ?? 1) - 1)) + 1;
				n++
			)
				out.add(n);

		return out;
	});

	/** True while the words are still where they were selected (the file changed: the marker is hidden, the card stays). */
	function still(
		start: number | undefined,
		end: number | undefined,
		quote: string | undefined,
		cut: boolean | undefined
	): boolean {
		if (start === undefined || end === undefined || !quote) return false;

		const now = stripInvisible(text.slice(start, end)).trim();

		return cut ? now.startsWith(quote) : now === quote;
	}

	/** The paragraph (0-based) a character offset is in. */
	function indexOf(offset: number): number {
		let low = 0;
		let high = starts.length - 1;

		while (low < high) {
			const mid = (low + high + 1) >> 1;

			if (starts[mid] <= offset) low = mid;
			else high = mid - 1;
		}

		return low;
	}

	$effect(() => {
		if (!highlights || !view) return;

		const all: Range[] = [];
		const hot: Range[] = [];

		for (const { item } of marks) {
			const range = rangeAtOffsets(view, item.at.start ?? 0, item.at.end ?? 0);

			if (range) (askStore.hovered === item.id ? hot : all).push(range);
		}

		CSS.highlights.set('ask-mark', new Highlight(...all));
		CSS.highlights.set('ask-mark-hot', new Highlight(...hot));
	});

	onDestroy(() => {
		if (!highlights) return;

		CSS.highlights.delete('ask-mark');
		CSS.highlights.delete('ask-mark-hot');
	});

	function selectParagraphs(from: number, to: number) {
		const first = view?.querySelector(`[data-para="${Math.min(from, to) + 1}"]`)?.firstChild;
		const last = view?.querySelector(`[data-para="${Math.max(from, to) + 1}"]`)?.firstChild;

		if (!first || !last) return;

		const end = last.textContent ?? '';

		window
			.getSelection()
			?.setBaseAndExtent(first, 0, last, end.endsWith('\n') ? end.length - 1 : end.length);
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.metaKey || e.ctrlKey || e.altKey) return;

		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();

			const next = Math.min(
				paragraphs.length - 1,
				Math.max(
					0,
					(cursor ?? (e.key === 'ArrowDown' ? -1 : paragraphs.length)) +
						(e.key === 'ArrowDown' ? 1 : -1)
				)
			);

			if (!e.shiftKey || cursor === null) anchor = next;

			cursor = next;
			view?.querySelector(`[data-para="${next + 1}"]`)?.scrollIntoView({ block: 'nearest' });

			if (e.shiftKey) selectParagraphs(anchor, next);
			else window.getSelection()?.removeAllRanges();

			return;
		}

		if (e.key === 'Enter' && cursor !== null) {
			e.preventDefault();

			if (window.getSelection()?.isCollapsed !== false) selectParagraphs(cursor, cursor);

			askAboutSelection();
		}
	}

	/** A click on a paragraph's number badge opens that card's comment (the number is a pseudo-element, so the click is read by where it lands). */
	function onclick(e: MouseEvent) {
		const target = (e.target instanceof Element ? e.target : null)?.closest<HTMLElement>(
			'[data-badge]'
		);

		if (!target) return;

		if (e.clientX < target.getBoundingClientRect().right - 36) return;

		const item = askStore.items(key)[Number(target.getAttribute('data-badge')?.split(',')[0]) - 1];

		if (item) askStore.opened = item.id;
	}
</script>

{#snippet para(x: DocxPara)}
	<svelte:element
		this={x.level ? `h${x.level}` : 'p'}
		class:docx-cursor={cursor === x.n - 1}
		class:docx-list={x.list}
		class:docx-tinted={tinted.has(x.n)}
		class="docx-para"
		data-ask-heading={x.level ? '' : undefined}
		data-badge={badges.get(x.n)?.join(',') || undefined}
		data-n={x.n}
		data-para={x.n}
		id="docx-p-{x.n}">{`${x.text}\n`}</svelte:element
	>
{/snippet}

<div class="h-full overflow-auto bg-muted/30 p-3 max-lg:p-2" data-testid="askdocx-scroll">
	{#if doc.pictures > 0}
		<p
			class="mx-auto mb-2 max-w-[46rem] text-caption text-muted-foreground"
			data-testid="askdocx-pictures"
		>
			{doc.pictures === 1 ? '1 picture or drawing is' : `${doc.pictures} pictures and drawings are`} in
			this file and not shown here.
		</p>
	{/if}

	{#if doc.cut}
		<p
			class="mx-auto mb-2 max-w-[46rem] text-caption text-muted-foreground"
			data-testid="askdocx-cut"
		>
			This file is very long. Only the first part is shown here, and only that part can be asked
			about.
		</p>
	{/if}

	<!-- the page is one part: its text is the paragraphs, a line each, character for character -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
	<div
		bind:this={view}
		aria-activedescendant={cursor !== null ? `docx-p-${cursor + 1}` : undefined}
		aria-label="The text of {name}. Up and Down move between paragraphs, Shift with them selects paragraphs, Enter asks about them."
		class="docx-page mx-auto max-w-[46rem] rounded-md border border-border bg-card p-6 text-body-sm text-card-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring max-lg:p-4"
		data-ask-from="docx"
		data-ask-part={path}
		data-ask-title={name}
		data-ask-version={version}
		data-ask-where={path}
		data-testid="askdocx-view"
		onblur={() => (cursor = null)}
		{onclick}
		{onkeydown}
		role="group"
		tabindex="0"
	>
		{#each doc.blocks as block, i (i)}{#if block.kind === 'p'}{@render para(
					block.para
				)}{:else}<table class="docx-table">
					<tbody
						>{#each block.rows as row, r (r)}<tr
								>{#each row as cell, c (c)}<td
										>{#each cell as x (x.n)}{@render para(x)}{/each}</td
									>{/each}</tr
							>{/each}</tbody
					>
				</table>{/if}{/each}
	</div>
</div>

<style>
	.docx-page {
		overflow-wrap: anywhere;
		line-height: 1.6;
	}

	.docx-para {
		position: relative;
		margin: 0 0 0.6rem;
		padding-left: 1.75rem;
		padding-right: 1.75rem;
		white-space: normal;
	}

	/* the paragraph's number: generated content, so it is never part of a selection or of the file's text */
	.docx-para::before {
		content: attr(data-n);
		position: absolute;
		left: 0;
		width: 1.4rem;
		text-align: right;
		font-size: 0.7rem;
		color: var(--color-muted-foreground);
		user-select: none;
		opacity: 0.7;
	}

	h1.docx-para {
		font-size: 1.4rem;
		font-weight: 650;
	}

	h2.docx-para {
		font-size: 1.2rem;
		font-weight: 650;
	}

	h3.docx-para,
	h4.docx-para,
	h5.docx-para,
	h6.docx-para {
		font-size: 1.05rem;
		font-weight: 600;
	}

	.docx-list {
		margin-left: 1rem;
	}

	.docx-table {
		width: 100%;
		margin: 0 0 0.75rem;
		border-collapse: collapse;
		table-layout: fixed;
	}

	.docx-table :global(td) {
		border: 1px solid var(--color-border);
		vertical-align: top;
		padding: 0.25rem 0.25rem 0 0.25rem;
	}

	.docx-tinted {
		background: color-mix(in oklab, var(--color-primary) 14%, transparent);
	}

	/* the number badge of a selected thing sits on the paragraph where it ends: colour AND shape, accent colour, never red */
	.docx-para[data-badge]::after {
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
		cursor: pointer;
	}

	.docx-cursor {
		box-shadow: inset 2px 0 0 var(--color-primary);
	}
</style>
