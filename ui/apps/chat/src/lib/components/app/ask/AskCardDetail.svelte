<script lang="ts">
	/**
	 * One selected thing's detail (docs/plans/select-and-ask.md 3.4): opened after the person picks that card, so it is not cramming. Where it came from, the
	 * full words (text nodes only, never HTML), the picture, and, for a card still above the message box, the comment (saved as typed), Move earlier, Move
	 * later and Remove. A card already sent shows the same, read only.
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { ASK_LIMITS } from '#lib/constants/ask.constants.ts';
	import { placeText } from '#lib/services/ask-parts.ts';
	import { askStore } from '#lib/stores/ask.svelte.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import type { AskItem } from '#lib/types/index.ts';
	import ArrowLeftIcon from 'phosphor-svelte/lib/ArrowLeftIcon';
	import ArrowRightIcon from 'phosphor-svelte/lib/ArrowRightIcon';
	import FolderOpenIcon from 'phosphor-svelte/lib/FolderOpenIcon';
	import TrashIcon from 'phosphor-svelte/lib/TrashIcon';

	interface Props {
		item: AskItem;
		/** its number: its place in the list */
		n: number;
		total: number;
		/** a card already sent: nothing can be changed */
		readonly?: boolean;
		oncomment?: (comment: string) => void;
		onmove?: (to: number) => void;
		onremove?: () => void;
		/** Enter in the comment, or a click on Done: closes the detail and keeps the card */
		onclose: () => void;
		/** false when the model cannot see pictures: the picture does not go, only the words */
		vision?: boolean;
	}

	let { item, n, onclose, oncomment, onmove, onremove, readonly = false, total, vision }: Props = $props();

	const place = $derived(placeText(item.at));
	const canShow = $derived((item.source.from === 'file' || item.source.from === 'pdf' || item.source.from === 'docx') && Boolean(item.source.where));

	function showInPanel() {
		sidePanel.show('files', item.source.where);
		sidePanel.wantPage = item.source.from === 'pdf' ? (item.at.page ?? null) : null;
		onclose();
	}
</script>

<div class="flex min-w-0 flex-col gap-3" data-testid="ask-detail">
	<div class="min-w-0">
		<div class="truncate text-body-sm font-medium" data-testid="ask-detail-title">[{n}] {item.source.title}{place ? ` · ${place}` : ''}</div>

		<div class="truncate text-caption text-muted-foreground">{item.source.label}{item.changed ? ' · The file changed after you selected this' : ''}{askStore.stale.includes(item.id) ? ' · The page changed since you picked this' : ''}</div>
	</div>

	{#if item.quote}
		<!-- text nodes only: nothing from a page or a file is ever rendered as HTML -->
		<pre class="max-h-72 overflow-auto rounded-md bg-muted p-2 font-mono text-caption whitespace-pre-wrap" data-testid="ask-detail-quote" tabindex="-1">{item.quote}</pre>
	{/if}

	{#if item.cut}
		<p class="text-caption text-muted-foreground">Cut to fit: only the first part of the words goes.</p>
	{/if}

	{#if item.picture}
		<img alt="What you selected" class="max-h-48 rounded-md border border-border object-contain" data-testid="ask-detail-picture" oncontextmenu={(event) => event.preventDefault()} src={item.picture.url} />

		{#if vision === false}
			<p class="text-caption text-muted-foreground" data-testid="ask-detail-no-vision">This model can't see pictures. Only the words go.</p>
		{/if}
	{/if}

	{#if readonly}
		{#if item.comment}
			<div class="min-w-0">
				<div class="text-caption text-muted-foreground">Your comment</div>

				<p class="text-body-sm break-words whitespace-pre-wrap" data-testid="ask-detail-comment">{item.comment}</p>
			</div>
		{/if}
	{:else}
		<label class="flex min-w-0 flex-col gap-1 text-caption text-muted-foreground">
			Comment (optional)

			<textarea
				class="min-h-11 w-full resize-none rounded-md border border-input bg-background px-2 py-2 text-body-sm text-foreground"
				data-ask-comment
				data-testid="ask-comment"
				maxlength={ASK_LIMITS.MAX_COMMENT}
				oninput={(e) => oncomment?.(e.currentTarget.value)}
				onkeydown={(e) => {
					if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
						e.preventDefault();
						onclose();
					}
				}}
				placeholder="What do you want to say about this?"
				rows="2"
				value={item.comment}
			></textarea>
		</label>

		<div class="flex flex-wrap items-center gap-2">
			<Button class="min-h-11 gap-1.5" data-testid="ask-move-earlier" disabled={n <= 1} onclick={() => onmove?.(n - 2)} size="sm" variant="outline">
				<ArrowLeftIcon aria-hidden="true" size={16} />Move earlier
			</Button>

			<Button class="min-h-11 gap-1.5" data-testid="ask-move-later" disabled={n >= total} onclick={() => onmove?.(n)} size="sm" variant="outline">
				Move later<ArrowRightIcon aria-hidden="true" size={16} />
			</Button>
		</div>
	{/if}

	<div class="flex flex-wrap items-center justify-between gap-2">
		{#if canShow}
			<Button class="min-h-11 gap-1.5" data-testid="ask-show-in-panel" onclick={showInPanel} size="sm" variant="ghost">
				<FolderOpenIcon aria-hidden="true" size={16} />Show in panel
			</Button>
		{:else}
			<span></span>
		{/if}

		{#if !readonly}
			<Button class="min-h-11 gap-1.5 text-destructive hover:text-destructive" data-testid="ask-remove" onclick={onremove} size="sm" variant="ghost">
				<TrashIcon aria-hidden="true" size={16} />Remove
			</Button>
		{/if}
	</div>
</div>
