<script lang="ts">
	/**
	 * One card for one selected thing (docs/plans/select-and-ask.md 3.4): a number, where it came from and ONE short line (the words, or what the picture is),
	 * a small speech mark when it has a comment, and (above the message box) a 44px remove button. Pressing the card opens its detail beside it: a solid popover,
	 * or a bottom sheet on a phone. Delete or Backspace removes the focused card, Alt+Left and Alt+Right move it.
	 */
	import AskCardDetail from '#lib/components/app/ask/AskCardDetail.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import * as Drawer from '@ggml-org/llama-ui/ui/drawer';
	import * as Popover from '@ggml-org/llama-ui/ui/popover';
	import { placeText } from '#lib/services/ask-parts.ts';
	import { deviceStore } from '#lib/stores/device.svelte.ts';
	import type { AskItem } from '#lib/types/index.ts';
	import ChatCircleTextIcon from 'phosphor-svelte/lib/ChatCircleTextIcon';
	import XIcon from 'phosphor-svelte/lib/XIcon';

	interface Props {
		item: AskItem;
		n: number;
		total: number;
		open: boolean;
		readonly?: boolean;
		onopen: (open: boolean) => void;
		oncomment?: (comment: string) => void;
		onmove?: (to: number) => void;
		onremove?: () => void;
		onhover?: (on: boolean) => void;
		/** false when the model cannot see pictures (the detail says only the words go); undefined when that is not known or not asked */
		vision?: boolean;
	}

	let { item, n, oncomment, onhover, onmove, onopen, onremove, open, readonly = false, total, vision }: Props = $props();

	const place = $derived(placeText({ ...item.at, heading: undefined }));
	const label = $derived(`${item.source.title}${place ? ` · ${place}` : ''}`);
	const line = $derived(item.kind === 'shapes' ? (item.quote?.split('\n')[0].trim() || 'Shapes on the board') : item.quote ? item.quote.replace(/\s+/g, ' ').trim() : item.kind === 'drawing' ? 'Drawing' : item.kind === 'page' ? 'Picture of the page' : item.kind === 'file' ? 'The whole picture' : 'Picture of an area');
	const spoken = $derived(`Selected ${n} of ${total}: ${item.source.title}${place ? `, ${place}` : ''}, "${line.slice(0, 80)}"${item.comment ? ', with a comment' : ''}`);

	function onkeydown(e: KeyboardEvent) {
		if (readonly) return;

		if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
			e.preventDefault();
			onmove?.(e.key === 'ArrowLeft' ? n - 2 : n);
		} else if (e.key === 'Delete' || e.key === 'Backspace') {
			e.preventDefault();
			onremove?.();
		}
	}
</script>

{#snippet face()}
	<span aria-hidden="true" class="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-caption font-semibold text-primary-foreground" data-testid="ask-card-number">{n}</span>

	<span class="min-w-0 flex-1">
		<span class="block truncate text-body-sm font-medium" data-testid="ask-card-label">{label}</span>

		<span class="block truncate text-caption text-muted-foreground" data-testid="ask-card-line">{item.quote ? `“${line}”` : line}</span>
	</span>

	{#if item.comment}
		<ChatCircleTextIcon aria-label="Has a comment" class="shrink-0 text-muted-foreground" data-testid="ask-card-commented" size={16} />
	{/if}
{/snippet}

<div
	class="relative flex min-w-40 max-w-64 shrink-0 items-center rounded-xl border border-border bg-muted"
	data-ask-id={item.id}
	data-testid="ask-card"
	onmouseenter={() => onhover?.(true)}
	onmouseleave={() => onhover?.(false)}
	role="listitem"
>
	{#if deviceStore.isMobile}
		<button aria-label={spoken} class="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-xl px-2 py-1 text-left" data-testid="ask-card-open" onclick={() => onopen(true)} {onkeydown} type="button">
			{@render face()}
		</button>

		<Drawer.Root onOpenChange={onopen} {open} shouldScaleBackground={false}>
			<Drawer.Content class="p-4 pb-8">
				<Drawer.Title class="sr-only">Selected thing {n}</Drawer.Title>

				<Drawer.Description class="sr-only">Its words, where it came from and your comment.</Drawer.Description>

				<AskCardDetail {item} {n} {oncomment} onclose={() => onopen(false)} {onmove} {onremove} {readonly} {total} {vision} />
			</Drawer.Content>
		</Drawer.Root>
	{:else}
		<Popover.Root onOpenChange={onopen} {open}>
			<Popover.Trigger aria-label={spoken} class="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-xl px-2 py-1 text-left" data-testid="ask-card-open" {onkeydown} type="button">
				{@render face()}
			</Popover.Trigger>

			<Popover.Content align="start" class="w-[min(24rem,calc(100vw-1rem))] bg-popover" data-testid="ask-popover" side="top">
				<AskCardDetail {item} {n} {oncomment} onclose={() => onopen(false)} {onmove} {onremove} {readonly} {total} {vision} />
			</Popover.Content>
		</Popover.Root>
	{/if}

	{#if !readonly}
		<Button aria-label="Remove selected thing {n}" class="size-11 shrink-0 rounded-xl" data-testid="ask-card-remove" onclick={onremove} size="icon" variant="ghost">
			<XIcon aria-hidden="true" size={16} />
		</Button>
	{/if}
</div>
