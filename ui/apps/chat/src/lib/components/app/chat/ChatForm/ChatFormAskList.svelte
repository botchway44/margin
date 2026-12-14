<script lang="ts">
	/**
	 * The things the person selected in the side panel, above the message box (docs/plans/select-and-ask.md 3.4). One line says how many and about how many tokens
	 * (with Remove all, which has an Undo), then one card each, scrolling sideways at every width. A card is edited where it is: press it to comment, move or
	 * remove it. A card just added opens its comment by itself; Enter or a click elsewhere closes it and keeps the card. Drag a card, or Alt+Left and Alt+Right,
	 * to reorder. The model is not called until the person presses Send.
	 */
	import AskCard from '#lib/components/app/ask/AskCard.svelte';
	import { ScrollCarousel } from '#lib/components/app/index.ts';
	import { ScrollCarouselVariant } from '#lib/enums/index.ts';
	import { askStore } from '#lib/stores/ask.svelte.ts';
	import { modelsStore } from '#lib/stores/index.ts';
	import { askTokens } from '#lib/utils/ask/list.ts';
	import { askTarget, chatIdOnPage } from '#lib/utils/ask/target.ts';
	import { page } from '$app/state';
	import { tick } from 'svelte';
	import { toast } from 'svelte-sonner';

	interface Props {
		class?: string;
	}

	let { class: className }: Props = $props();

	const key = $derived(askTarget(chatIdOnPage(page.route.id, page.params.id)).key);
	const items = $derived(askStore.items(key));
	const tokens = $derived(Math.round(askTokens(items) / 10) * 10);
	let list = $state<HTMLElement>();
	// whether the model can see pictures: false only when it is known (an unknown model is treated as able, as the request is built)
	const vision = $derived.by(() => {
		void modelsStore.props.cacheVersion;
		const id = modelsStore.activeModelId;
		const modalities = id ? modelsStore.props.getModelModalities(id) : null;

		return modalities ? modalities.vision : undefined;
	});

	// a card just added opens its comment at once
	$effect(() => {
		const added = askStore.justAdded;

		if (!added || added.key !== key) return;

		askStore.opened = added.id;
		askStore.settle();
	});

	// the card that held the focus keeps it when it moves, so Alt+Arrow can go on
	async function move(id: string, to: number) {
		askStore.move(key, id, to);
		await tick();
		list?.querySelector<HTMLElement>(`[data-ask-id="${CSS.escape(id)}"] [data-testid="ask-card-open"]`)?.focus();
	}

	// one card removed (its cross, the Delete key, the sheet's Remove): Undo puts it back where it was
	function removeOne(id: string) {
		const at = items.findIndex((i) => i.id === id);
		const gone = items[at];

		if (!gone) return;

		askStore.remove(key, id);
		toast('Removed a selected thing', { action: { label: 'Undo', onClick: () => askStore.restoreOne(key, gone, at) } });
	}

	function removeAll() {
		const gone = askStore.clear(key);

		toast('Removed all selected things', { action: { label: 'Undo', onClick: () => askStore.restore(key, gone) } });
	}

	// drag a card to another place (pointer events: mouse, trackpad, finger); a press that does not move is a click
	let drag: { id: string; x: number; moved: boolean } | null = null;
	let dragged = false;

	function pointerdown(e: PointerEvent, id: string) {
		if (e.button !== 0 || (e.target instanceof Element && e.target.closest('[data-testid="ask-card-remove"]'))) return;

		dragged = false;
		drag = { id, moved: false, x: e.clientX };
	}

	function pointermove(e: PointerEvent) {
		if (drag && Math.abs(e.clientX - drag.x) > 8) drag.moved = true;
	}

	function pointerup(e: PointerEvent) {
		const current = drag;

		drag = null;

		if (!current?.moved) return;

		const over = document.elementsFromPoint(e.clientX, e.clientY).map((el) => el.closest<HTMLElement>('[data-ask-id]')).find((el) => el !== null);
		const target = over?.getAttribute('data-ask-id');
		const to = items.findIndex((i) => i.id === target);

		// the click that follows a drag must not open the card
		dragged = true;

		if (to >= 0 && target !== current.id) void move(current.id, to);
	}
</script>

{#if items.length > 0}
	<div class={className} data-testid="ask-list">
		<div class="mb-1 flex items-center justify-between gap-2 px-3 text-caption text-muted-foreground">
			<span data-testid="ask-count">{items.length} selected · about {tokens.toLocaleString()} tokens</span>

			<button class="inline-flex min-h-11 items-center rounded-md px-2 hover:text-foreground" data-testid="ask-remove-all" onclick={removeAll} type="button">Remove all</button>
		</div>

		<ScrollCarousel gapSize="2" variant={ScrollCarouselVariant.CENTER}>
			<div
				bind:this={list}
				class="flex gap-2 pl-3"
				onclickcapture={(e) => {
					if (!dragged) return;

					dragged = false;
					e.stopPropagation();
					e.preventDefault();
				}}
				onpointercancel={() => (drag = null)}
				onpointermove={pointermove}
				onpointerup={pointerup}
				role="list"
			>
				{#each items as item, i (item.id)}
					<div onpointerdown={(e) => pointerdown(e, item.id)} role="presentation">
						<AskCard
							{item}
							n={i + 1}
							oncomment={(c) => askStore.setComment(key, item.id, c)}
							onhover={(on) => (askStore.hovered = on ? item.id : null)}
							onmove={(to) => void move(item.id, to)}
							onopen={(open) => (askStore.opened = open ? item.id : askStore.opened === item.id ? null : askStore.opened)}
							onremove={() => removeOne(item.id)}
							open={askStore.opened === item.id}
							total={items.length}
							{vision}
						/>
					</div>
				{/each}
			</div>
		</ScrollCarousel>

		<div aria-live="polite" class="sr-only">{askStore.announcement}</div>
	</div>
{/if}
