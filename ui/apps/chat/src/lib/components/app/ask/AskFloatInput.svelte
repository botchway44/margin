<script lang="ts">
	/**
	 * The comment popover next to the selected thing (docs/plans/floating-ask-input.md 2): a small dark popover right under the selected words, area or drawing
	 * (above them when there is no room, kept inside the panel), with ONE muted line (what kind of thing and its first words, so the person sees what goes before
	 * it is added) and ONE field with a check. Enter or the check adds the card with that comment (empty is fine); nothing is ever sent from here. A numbered
	 * bubble reopens it on that card: the comment is the card's own (askStore), the same one the card in the chat edits, and it saves as it is typed.
	 * Esc: with words typed it clears them; with none it closes (a pending selection is put back, so its pill returns); a second Esc then clears the selection.
	 * The pending selection is outlined here (dashed blue, like every mark) because the live selection is gone once the field has the focus.
	 */
	import { ASK_LIMITS } from '#lib/constants/ask.constants.ts';
	import { addAskItem } from '#lib/services/ask.service.ts';
	import { placeText } from '#lib/services/ask-parts.ts';
	import { askFloat } from '#lib/stores/ask-float.svelte.ts';
	import { askStore } from '#lib/stores/ask.svelte.ts';
	import type { AskItem } from '#lib/types/index.ts';
	import type { EdgeRect } from '#lib/utils/ask/line-rects.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import { place, type Placed } from '#lib/utils/ask/float-place.ts';
	import { askTarget, chatIdOnPage } from '#lib/utils/ask/target.ts';
	import { cpSlice } from '#lib/utils/pins-block.ts';
	import { page } from '$app/state';
	import CheckIcon from 'phosphor-svelte/lib/CheckIcon';
	import { tick, untrack } from 'svelte';

	const PLACEHOLDER = 'Tell the model what to change';
	const PREVIEW_CHARS = 80;
	const KIND: Record<AskItem['kind'], string> = { area: 'Area', drawing: 'Drawing', file: 'Whole file', page: 'Whole page', shapes: 'Shapes', words: 'Words' };

	const target = $derived(askFloat.target);
	const key = $derived(askTarget(chatIdOnPage(page.route.id, page.params.id), page.route.id).key);
	const item = $derived(target?.kind === 'new' ? target.item : target ? askStore.items(key).find((i) => i.id === target.id) : undefined);
	let typed = $state('');
	let box = $state<HTMLElement>();
	let field = $state<HTMLInputElement>();
	let placed = $state<Placed | null>(null);
	let outline = $state<EdgeRect[]>([]);
	/** the popover is never wider than the panel it sits in */
	let room = $state<number | undefined>();
	let frame = 0;
	/** an add is in flight: a second Enter or click cannot add the same card twice */
	let busy = false;
	/** where the popover was opened: the chat, the tab and the file */
	let watched: string | null = null;

	// a new pending thing starts with an empty field; an existing card shows its own comment
	const comment = $derived(target?.kind === 'edit' ? (item?.comment ?? '') : typed);
	const chip = $derived(item ? placeText({ ...item.at, heading: undefined }) || KIND[item.kind] : '');
	const heading = $derived(item?.at.heading ? ` under “${item.at.heading}”` : '');
	const preview = $derived.by(() => {
		const words = item?.quote?.replace(/\s+/g, ' ').trim() ?? '';

		if (!words) return item ? (item.kind === 'drawing' ? 'A picture of what you drew' : 'A picture of this part') : '';

		return words.length > PREVIEW_CHARS ? `${words.slice(0, PREVIEW_CHARS).trimEnd()}…` : words;
	});

	function measure() {
		const t = askFloat.target;

		if (!t) return;

		const anchor = t.anchor();

		if (!anchor || (t.kind === 'edit' && !item)) {
			finish(false);

			return;
		}

		const panel = document.querySelector('[data-testid="side-panel"]')?.getBoundingClientRect();
		const area: EdgeRect = panel ? { bottom: panel.bottom, left: panel.left, right: panel.right, top: panel.top } : { bottom: innerHeight, left: 0, right: innerWidth, top: 0 };

		room = Math.max(0, area.right - area.left - 16);
		const size = { h: box?.offsetHeight ?? 88, w: box?.offsetWidth ?? 360 };
		const lines = t.kind === 'new' ? (t.boxes?.() ?? []) : [];

		placed = place({ anchor, frame: area, size });

		// flipped above: it hangs over the FIRST line of the words, not over the last
		if (placed.side === 'above' && lines.length > 1) {
			const first = lines.reduce((a, r) => (r.top < a.top ? r : a));

			placed = place({ anchor: first, frame: area, prefer: 'above', size });
		}

		outline = lines;
	}

	function schedule() {
		cancelAnimationFrame(frame);
		frame = requestAnimationFrame(measure);
	}

	/** closes; the focus goes back to what had it. `restore`: a pending selection is put back (Esc), so the pill is there again. */
	function finish(restore: boolean) {
		const t = askFloat.target;

		askFloat.close();
		placed = null;
		typed = '';
		watched = null;

		if (!t) return;

		if (t.opener?.isConnected) t.opener.focus({ preventScroll: true });

		if (restore && t.kind === 'new') t.restore?.();
	}

	async function commit() {
		const t = askFloat.target;

		if (!t || busy) return;

		if (t.kind === 'edit') return finish(false);

		// the target is let go BEFORE the awaits: nothing can add it a second time
		busy = true;

		const text = cpSlice(typed.trim() === '' ? '' : typed, ASK_LIMITS.MAX_COMMENT);

		askFloat.close();
		placed = null;
		typed = '';
		watched = null;

		try {
			if (await addAskItem({ ...t.item, comment: text }, t.chat)) t.onadded?.(t.item.id);
		} catch {
			// a failed add leaves nothing half done: the focus still goes back
		} finally {
			busy = false;
		}

		if (t.opener?.isConnected) t.opener.focus({ preventScroll: true });
	}

	function type(value: string) {
		if (target?.kind === 'edit') askStore.setComment(key, target.id, value);
		else typed = value;
	}

	// the popover opens: the field has the focus
	$effect(() => {
		if (!target) return;

		// a new target never starts with the last one's words
		untrack(() => (typed = ''));

		void tick().then(() => {
			measure();
			field?.focus({ preventScroll: true });
			schedule();
		});
	});

	// follows scroll, resize and zoom; the card's detail in the chat opening takes over (one editor at a time)
	$effect(() => {
		if (!target) return;

		const keydown = (event: KeyboardEvent) => {
			if (event.key !== 'Escape' || !askFloat.target) return;

			event.preventDefault();
			event.stopPropagation();

			if (typed !== '' && askFloat.target.kind === 'new') typed = '';
			else finish(true);
		};

		window.addEventListener('scroll', schedule, true);
		window.addEventListener('resize', schedule);
		window.addEventListener('keydown', keydown, true);

		return () => {
			cancelAnimationFrame(frame);
			window.removeEventListener('scroll', schedule, true);
			window.removeEventListener('resize', schedule);
			window.removeEventListener('keydown', keydown, true);
		};
	});

	$effect(() => {
		if (askStore.opened && askFloat.target) {
			askFloat.close();
			placed = null;
			typed = '';
			watched = null;
		}
	});

	// the thing it was for is gone (the card removed, another chat, another file): it closes
	$effect(() => {
		const t = askFloat.target;

		if (!t) return;

		const gone = t.kind === 'edit' && !askStore.items(key).some((i) => i.id === t.id);
		const where = `${key}|${sidePanel.tab}|${sidePanel.file ?? ''}`;

		untrack(() => {
			if (gone || (watched !== null && watched !== where)) {
				finish(false);

				return;
			}

			watched = where;
		});
	});

	// a press outside an unconfirmed popover drops it (a new selection or another card then has the room)
	$effect(() => {
		if (!target) return;

		const away = (event: PointerEvent) => {
			if (event.target instanceof Node && !box?.contains(event.target)) finish(false);
		};

		window.addEventListener('pointerdown', away, true);

		return () => window.removeEventListener('pointerdown', away, true);
	});
</script>

{#if target}
	{#each outline as r, i (i)}
		<div
			style:height="{r.bottom - r.top}px"
			style:left="{r.left}px"
			style:top="{r.top}px"
			style:width="{r.right - r.left}px"
			class="pointer-events-none fixed z-40 rounded-sm border-[1.5px] border-dashed border-ask-mark bg-ask-mark-fill"
			class:invisible={!placed || placed.hidden}
			data-testid="ask-pending-mark"
		></div>
	{/each}

	<div
		bind:this={box}
		style:left="{placed?.x ?? 0}px"
		style:top="{placed?.y ?? 0}px"
		style:max-width={room === undefined ? undefined : `${room}px`}
		aria-label="Comment on the selected thing"
		class="ask-float fixed z-50 flex w-[min(22.5rem,calc(100vw-1rem))] flex-col gap-1 rounded-2xl border border-(--ask-pill-edge) bg-(--ask-pill-bg) p-1.5 text-(--ask-pill-fg) shadow-(--elevation-raised) {!placed ? 'pointer-events-none opacity-0' : placed.hidden ? 'invisible' : ''}"
		data-side={placed?.side}
		data-testid="ask-float"
		role="dialog"
	>
		<div class="flex min-w-0 items-center gap-2 px-1.5 pt-0.5 text-caption">
			<span class="max-w-[60%] shrink-0 truncate rounded-full bg-white/15 px-2 py-0.5" data-testid="ask-float-kind">{chip}{heading}</span>

			<span class="min-w-0 truncate text-(--ask-pill-muted)" data-testid="ask-float-preview">{preview}</span>
		</div>

		<form
			class="flex items-center gap-1"
			onsubmit={(event) => {
				event.preventDefault();
				void commit();
			}}
		>
			<input
				bind:this={field}
				aria-label={PLACEHOLDER}
				autocomplete="off"
				class="h-9 min-w-0 flex-1 rounded-lg bg-transparent px-1.5 text-body-sm outline-none placeholder:text-(--ask-pill-muted) focus-visible:ring-2 focus-visible:ring-white/60 max-lg:h-11"
				data-testid="ask-float-input"
				maxlength={ASK_LIMITS.MAX_COMMENT}
				oninput={(event) => type(event.currentTarget.value)}
				placeholder={PLACEHOLDER}
				type="text"
				value={comment}
			/>

			<button aria-label={target.kind === 'edit' ? 'Save the comment' : 'Add to chat'} class="flex size-9 shrink-0 items-center justify-center rounded-full bg-white text-black outline-none hover:bg-white/85 focus-visible:ring-2 focus-visible:ring-white/60 max-lg:size-11" data-testid="ask-float-add" type="submit">
				<CheckIcon aria-hidden="true" size={18} weight="bold" />
			</button>
		</form>
	</div>
{/if}

<style>
	/* it fades and settles in 120 ms: contained motion only */
	.ask-float {
		animation: ask-float-in 120ms ease-out;
	}

	.ask-float[data-side='above'] {
		transform-origin: bottom left;
	}

	@keyframes ask-float-in {
		from {
			opacity: 0;
			transform: scale(0.98);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.ask-float {
			animation: none;
		}
	}
</style>
