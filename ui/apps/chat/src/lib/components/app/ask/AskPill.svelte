<script lang="ts">
	/**
	 * The Ask pill (docs/plans/ask-pill.md): ONE compact, dark, floating toolbar, always ONE row, for everything done on a picture, a PDF page, or a still of the panel. It takes the
	 * room its surface gives it (measured, not fixed breakpoints) and spends it in three steps: with room, Select, Area, Pen, Shapes, Text, Style (ink and line width), More (Undo, Redo,
	 * Delete), Add to chat and Done; with less, Style moves into More and Add to chat is an icon; with the least (a phone-sized panel with 44 px buttons) Area and Text move into More as
	 * well. Each menu (Shapes, Style, More) is one small menu at a time, reachable by keyboard (focus moves into it, the arrows walk it); Escape closes the menu, then leaves the tool.
	 * The surface says what it can do: a text surface that has no still yet gets Select and Area only. "Add to chat" adds the marks as ONE card; with no marks it asks about the whole
	 * picture (or page) where the surface can. Done drops marks that were not added, with a toast that has Undo (the surface decides how Undo brings them back). Every button has a name and a tip.
	 */
	import AskPillButton from '#lib/components/app/ask/AskPillButton.svelte';
	import { ASK_INK } from '#lib/constants/ask.constants.ts';
	import { type AskInk, type InkTool, isShapeTool, type ShapeTool, type Thick } from '#lib/utils/ask/ink.svelte.ts';
	import ArrowUpRightIcon from 'phosphor-svelte/lib/ArrowUpRightIcon';
	import ArrowUUpLeftIcon from 'phosphor-svelte/lib/ArrowUUpLeftIcon';
	import ArrowUUpRightIcon from 'phosphor-svelte/lib/ArrowUUpRightIcon';
	import CircleIcon from 'phosphor-svelte/lib/CircleIcon';
	import CursorIcon from 'phosphor-svelte/lib/CursorIcon';
	import LineSegmentIcon from 'phosphor-svelte/lib/LineSegmentIcon';
	import NumberCircleOneIcon from 'phosphor-svelte/lib/NumberCircleOneIcon';
	import PenIcon from 'phosphor-svelte/lib/PenIcon';
	import RectangleIcon from 'phosphor-svelte/lib/RectangleIcon';
	import SelectionIcon from 'phosphor-svelte/lib/SelectionIcon';
	import TextTIcon from 'phosphor-svelte/lib/TextTIcon';
	import TrashIcon from 'phosphor-svelte/lib/TrashIcon';
	import DotsThreeIcon from 'phosphor-svelte/lib/DotsThreeIcon';
	import PaperPlaneTiltIcon from 'phosphor-svelte/lib/PaperPlaneTiltIcon';
	import XIcon from 'phosphor-svelte/lib/XIcon';
	import { setContext, tick } from 'svelte';
	import { toast } from 'svelte-sonner';

	interface Props {
		ink: AskInk;
		/** the surface is ready to be asked about (its picture is decoded, its page drawn) */
		ready: boolean;
		/** Area is offered (a surface of words, a picture, a page) */
		area?: boolean;
		/** the drawing tools are offered: Pen, Shapes, Text, Style, More, Done. False for a text surface that has no still yet. */
		draw?: boolean;
		/** the surface can ask about all of it (Add to chat with no marks); the words say which: "Ask about this picture" */
		wholeLabel?: string;
		/** what Select does here, in the muted line of its tip */
		selectHint?: string;
		/** the tool buttons take their effect through the surface (a still may have to be taken first) */
		ontool: (tool: InkTool) => void;
		/** Add to chat with marks: they become one card */
		onadd: () => void;
		/** Add to chat with no marks: the whole picture */
		onwhole?: () => void;
		/** the test id of Done (the X) */
		donetestid?: string;
		/** Done (the X): by default the same as Select */
		ondone?: () => void;
		/** where it floats: `sticky` sits at the bottom of what scrolls with the picture (a picture, a page); `fixed` at the bottom of a surface that does not scroll; `strip` sits in a slim strip of its own under the surface (the live browser's still) */
		float?: 'fixed' | 'sticky' | 'strip';
		/** not shown (kept in place), while a picture of what is under it is taken */
		hidden?: boolean;
		/** the live page has a picked block waiting for its comment: the bin can drop it (a still has marks instead) */
		pending?: boolean;
		/** the bin with a picked block and no marks: drop the block */
		ondrop?: () => void;
		/** the live browser's strip: a button's tip is given here (its words, or null) to show in the strip's own line, because a tip above the pill would lie over the native page */
		ontip?: (text: string | null) => void;
	}

	let { area = true, draw = true, float = 'sticky', hidden = false, donetestid = 'ask-done', ink, onadd, ondone, ondrop, ontip, ontool, onwhole, pending = false, ready, selectHint = 'Look at it and scroll as usual', wholeLabel }: Props = $props();

	// a surface that has no room for a floating tip shows it itself (the buttons read this)
	// svelte-ignore state_referenced_locally
	if (ontip) setContext('ask-pill-tip-sink', ontip);

	type Menu = 'more' | 'shape' | 'style';
	type Tier = 'full' | 'small' | 'tiny';

	const INK_NAMES = ['Terracotta', 'Blue', 'Green', 'Violet', 'Teal', 'Charcoal'] as const;
	const SHAPES: { id: ShapeTool | 'step'; label: string; Icon: typeof LineSegmentIcon }[] = [
		{ Icon: LineSegmentIcon, id: 'line', label: 'Line' },
		{ Icon: ArrowUpRightIcon, id: 'arrow', label: 'Arrow' },
		{ Icon: RectangleIcon, id: 'box', label: 'Rectangle' },
		{ Icon: CircleIcon, id: 'ellipse', label: 'Ellipse' },
		{ Icon: NumberCircleOneIcon, id: 'step', label: 'Step' }
	];
	const WIDTHS: { id: Thick; label: string; bar: number }[] = [
		{ bar: 2, id: 1, label: 'Thin' },
		{ bar: 4, id: 2, label: 'Medium' },
		{ bar: 7, id: 3, label: 'Thick' }
	];
	/** the button each menu belongs to: focus goes back to it when Escape closes the menu */
	const OWNER: Record<Menu, string> = { more: 'ask-more', shape: 'ask-tool-shape', style: 'ask-style' };
	const MENU_SELECTOR = '[data-testid$="-menu"]';

	let menu = $state<Menu | null>(null);
	/** the width the surface gives the pill (its dock), measured */
	let room = $state(0);
	let touch = $state(false);
	let bar = $state<HTMLElement>();

	// 44 px buttons under 1024 (the `max-lg` rule of the buttons), 36 px above
	$effect(() => {
		const query = window.matchMedia('(max-width: 1023.98px)');
		const set = () => (touch = query.matches);

		set();
		query.addEventListener('change', set);

		return () => query.removeEventListener('change', set);
	});

	/** what each step needs in pixels: its buttons, the gaps between, the pill's padding and border, the dock's padding */
	const tier = $derived.by<Tier>(() => {
		const s = touch ? 44 : 36;
		const addText = touch ? 108 : 100;
		const chrome = 8;
		const full = 8 * s + addText + 16 + chrome;
		const small = 8 * s + 14 + chrome;

		return room === 0 || room >= full ? 'full' : room >= small ? 'small' : 'tiny';
	});
	const shapeNow = $derived(SHAPES.find((s) => s.id === ink.shape) ?? SHAPES[2]);
	const ShapeIcon = $derived(shapeNow.Icon);
	const shapeOn = $derived(isShapeTool(ink.tool) || ink.tool === 'step');
	const inkName = $derived(INK_NAMES[ASK_INK.palette.findIndex((c) => c === ink.colour)] ?? 'Ink');
	const hasMarks = $derived(ink.has);
	/** the tool in hand has a button on the bar (Area and Text sit in More at the narrowest step); when it has not, More is the one tab stop of the bar */
	const onBar = $derived(ink.tool === 'select' || (ink.tool === 'area' && (tier !== 'tiny' || !draw)) || (draw && (ink.tool === 'draw' || shapeOn || (ink.tool === 'text' && tier !== 'tiny'))));
	const widthNow = $derived(WIDTHS.find((w) => w.id === ink.thick));
	/** the add button: with marks it adds them (one card), with none it asks about all of it; off while an add is in flight */
	const addOff = $derived(!ready || ink.adding || (!hasMarks && !onwhole));

	function pick(tool: InkTool) {
		menu = null;
		ontool(tool);
	}

	function pickShape(id: ShapeTool | 'step') {
		ink.shape = id;
		pick(id);
	}

	function toggle(next: Menu) {
		menu = menu === next ? null : next;
	}

	/** the bin takes the picked mark, or all of them; one Undo brings them back */
	function bin() {
		menu = null;

		// a picked block on the live page, no marks: the bin drops the block
		if (!hasMarks && pending && ondrop) return ondrop();

		const had = ink.selected !== null;
		const gone = ink.remove();

		if (gone === 0) return;

		toast.info(had ? 'Mark removed.' : `${gone} ${gone === 1 ? 'mark' : 'marks'} cleared.`, { action: { label: 'Undo', onClick: () => ink.undo() } });
	}

	/** Done: the surface says how (it may have a still to lift); by default marks not added are dropped with an Undo and the pill goes back to Select */
	function done() {
		menu = null;

		if (ondone) return ondone();

		ink.dropForDone();
		pick('select');
	}

	function addToChat() {
		menu = null;

		if (ink.adding) return;

		if (hasMarks) onadd();
		else onwhole?.();
	}

	/** the buttons of the bar itself (not those inside an open menu) */
	const barButtons = () => [...(bar?.querySelectorAll<HTMLButtonElement>('button[data-testid]:not(:disabled)') ?? [])].filter((b) => !b.closest(MENU_SELECTOR));

	function keydown(event: KeyboardEvent) {
		const inMenu = event.target instanceof Element ? event.target.closest(MENU_SELECTOR) : null;

		if (event.key === 'Escape') {
			// a menu first, then the tool: the surface (and the page) only hear an Escape the pill did not use
			if (menu) {
				event.preventDefault();
				event.stopPropagation();
				const owner = OWNER[menu];

				menu = null;
				bar?.querySelector<HTMLElement>(`[data-testid="${owner}"]`)?.focus();
			} else if (ink.tool !== 'select') {
				event.preventDefault();
				event.stopPropagation();
				pick('select');
			}

			return;
		}

		if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
			event.preventDefault();
			if (event.shiftKey) ink.redo();
			else ink.undo();

			return;
		}

		if (inMenu) {
			// in a menu the arrows walk its items
			const items = [...inMenu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
			const at = items.findIndex((b) => b === document.activeElement);
			const next = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? at + 1 : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? at - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : null;

			if (next === null || items.length === 0) return;

			event.preventDefault();
			items[(next + items.length) % items.length].focus();

			return;
		}

		if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;

		// one stop in the toolbar: Left and Right move between the buttons
		const buttons = barButtons();
		const at = buttons.findIndex((b) => b === document.activeElement);

		if (at === -1) return;

		event.preventDefault();
		buttons[(at + (event.key === 'ArrowRight' ? 1 : buttons.length - 1)) % buttons.length].focus();
	}

	// a click anywhere else closes the open menu
	$effect(() => {
		if (!menu) return;

		const away = (event: PointerEvent) => {
			if (event.target instanceof Node && !bar?.contains(event.target)) menu = null;
		};

		document.addEventListener('pointerdown', away, true);

		return () => document.removeEventListener('pointerdown', away, true);
	});

	/**
	 * In the live browser's strip an open menu must NOT float over the page: the page is a native view above everything in the chat page, so it would cover the menu (and Area and
	 * Text, which sit in More at narrow widths, could not be reached). The menu opens in the strip's own space instead: the dock grows by the menu's height, the page area shrinks
	 * by the same (LiveBrowser's observer places the page again), and the menu sits above the pill inside that room.
	 */
	let menuRoom = $state(0);

	// an open menu: kept inside its surface (slid back in from an edge, opened below the pill when there is no room above), and the focus moves into it
	$effect(() => {
		if (!menu) {
			menuRoom = 0;

			return;
		}

		void tick().then(() => {
			const el = bar?.querySelector<HTMLElement>(MENU_SELECTOR);
			const dock = bar?.closest<HTMLElement>('[data-testid="ask-pill-dock"]');

			if (!el || !dock) return;

			el.style.translate = '0px';
			el.style.top = '';
			el.style.bottom = '';
			el.style.marginTop = '';
			el.style.marginBottom = '';

			// no room above inside what clips it (a short panel): the menu opens below the pill instead (the strip makes its own room above, below)
			let clip: HTMLElement | null = float === 'strip' ? null : dock.parentElement;

			while (clip && !/(auto|scroll|hidden|clip)/.test(getComputedStyle(clip).overflowY)) clip = clip.parentElement;

			if (float === 'strip') menuRoom = Math.ceil(el.offsetHeight) + 8;

			if (clip && el.getBoundingClientRect().top < clip.getBoundingClientRect().top) {
				el.style.bottom = 'auto';
				el.style.top = '100%';
				el.style.marginBottom = '0';
				el.style.marginTop = '0.5rem';
			}

			const m = el.getBoundingClientRect();
			const d = dock.getBoundingClientRect();
			const shift = m.left < d.left ? d.left - m.left : m.right > d.right ? d.right - m.right : 0;

			if (shift) el.style.translate = `${shift}px`;

			(el.querySelector('[aria-checked="true"]:not(:disabled), button:not(:disabled)') as HTMLElement | null)?.focus();
		});
	});

	// leaving the drawing tools (a text surface dropped its still) closes a menu that belongs to them
	$effect(() => {
		if (!draw) menu = null;
	});

	// a menu that belongs to a step the pill no longer shows closes with it
	$effect(() => {
		if (menu === 'style' && tier !== 'full') menu = null;
	});

	const MENU = 'absolute bottom-full z-30 mb-2 rounded-xl border border-(--ask-pill-edge) bg-(--ask-pill-bg) p-1 text-(--ask-pill-fg) shadow-(--elevation-raised) ask-pill-menu';
	const ROW = 'flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-body-sm outline-none hover:bg-(--ask-pill-hover) focus-visible:ring-2 focus-visible:ring-white/70 disabled:pointer-events-none disabled:opacity-40 max-lg:min-h-11';
</script>

<div bind:clientWidth={room} class="pointer-events-none z-20 flex w-full items-start justify-center {float === 'strip' ? 'relative shrink-0 py-1.5' : float === 'sticky' ? 'sticky bottom-3 h-0' : 'absolute inset-x-0 bottom-3'} {hidden ? 'invisible' : ''}" data-testid="ask-pill-dock" style:padding-top={float === 'strip' && menuRoom > 0 ? `${menuRoom + 6}px` : undefined}>
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div
		class="pointer-events-auto flex w-fit max-w-full flex-nowrap items-center justify-center gap-0.5 rounded-[1.375rem] border border-(--ask-pill-edge) bg-(--ask-pill-bg) p-1 shadow-(--elevation-raised) {float === 'sticky' ? '-translate-y-full' : ''}"
		data-testid="ask-pill"
		data-tier={tier}
	>
		<div bind:this={bar} aria-label="Marking tools" class="contents" onkeydown={keydown} role="toolbar" tabindex="-1">
			<AskPillButton active={ink.tool === 'select'} label="Select element" pressed={ink.tool === 'select'} sub={selectHint} onclick={() => pick('select')} testid="ask-tool-select" tabindex={ink.tool === 'select' || (!onBar && !draw) ? 0 : -1} edge="start">
				<CursorIcon aria-hidden="true" size={18} />
			</AskPillButton>

			{#if area && (tier !== 'tiny' || !draw)}
				<AskPillButton active={ink.tool === 'area'} label="Area" pressed={ink.tool === 'area'} sub="Drag a box round a part to ask about it" onclick={() => pick('area')} testid="ask-tool-area" tabindex={ink.tool === 'area' ? 0 : -1} disabled={!ready} edge="start">
					<SelectionIcon aria-hidden="true" size={18} />
				</AskPillButton>
			{/if}

			{#if draw}
				<AskPillButton active={ink.tool === 'draw'} label="Pen" pressed={ink.tool === 'draw'} sub="Draw freehand" onclick={() => pick('draw')} testid="ask-tool-draw" tabindex={ink.tool === 'draw' ? 0 : -1} disabled={!ready} edge={area && tier !== 'tiny' ? undefined : 'start'}>
					<PenIcon aria-hidden="true" size={18} />
				</AskPillButton>

				<span class="relative inline-flex">
					<AskPillButton active={shapeOn} expanded={menu === 'shape'} haspopup label="Shapes: {shapeNow.label}" quiet={menu === 'shape'} sub="Line, arrow, rectangle, ellipse, step" onclick={() => toggle('shape')} testid="ask-tool-shape" tabindex={shapeOn ? 0 : -1} disabled={!ready}>
						<ShapeIcon aria-hidden="true" size={18} />
					</AskPillButton>

					{#if menu === 'shape'}
						<div class="{MENU} left-0 min-w-40" aria-label="Shapes" data-testid="ask-shape-menu" role="menu">
							{#each SHAPES as s (s.id)}
								<button aria-checked={ink.shape === s.id && shapeOn} class="{ROW} {ink.shape === s.id && shapeOn ? 'bg-(--ask-pill-active)' : ''}" data-testid="ask-shape-{s.id}" onclick={() => pickShape(s.id)} role="menuitemradio" type="button">
									<s.Icon aria-hidden="true" size={18} />{s.label}
								</button>
							{/each}
						</div>
					{/if}
				</span>

				{#if tier !== 'tiny'}
					<AskPillButton active={ink.tool === 'text'} label="Text note" pressed={ink.tool === 'text'} sub="Type a short label on the picture" onclick={() => pick('text')} testid="ask-tool-text" tabindex={ink.tool === 'text' ? 0 : -1} disabled={!ready}>
						<TextTIcon aria-hidden="true" size={18} />
					</AskPillButton>
				{/if}

				{#if tier === 'full'}
					<span class="relative inline-flex">
						<AskPillButton expanded={menu === 'style'} haspopup label="Ink color and line width" quiet={menu === 'style'} sub="{inkName}, {widthNow?.label.toLowerCase()}" onclick={() => toggle('style')} testid="ask-style" tabindex={-1}>
							<span class="size-4 rounded-full border border-white/40" data-testid="ask-ink-swatch" style:background={ink.colour}></span>
						</AskPillButton>

						{#if menu === 'style'}
							<div class="{MENU} left-1/2 -translate-x-1/2" aria-label="Ink color and line width" data-testid="ask-style-menu" role="menu">
								{@render swatches()}
								{@render widths()}
							</div>
						{/if}
					</span>
				{/if}

				<span class="relative inline-flex">
					<AskPillButton expanded={menu === 'more'} haspopup label="More" quiet={menu === 'more'} sub={tier === 'full' ? 'Undo, redo, delete' : 'Tools, ink, undo, redo, delete'} onclick={() => toggle('more')} testid="ask-more" tabindex={onBar ? -1 : 0} edge="end">
						<DotsThreeIcon aria-hidden="true" size={18} weight="bold" />
					</AskPillButton>

					{#if menu === 'more'}
						<div class="{MENU} right-0 min-w-44" aria-label="More" data-testid="ask-more-menu" role="menu">
							{#if tier === 'tiny'}
								{#if area}
									<button aria-checked={ink.tool === 'area'} class="{ROW} {ink.tool === 'area' ? 'bg-(--ask-pill-active)' : ''}" data-testid="ask-tool-area" disabled={!ready} onclick={() => pick('area')} role="menuitemradio" type="button"><SelectionIcon aria-hidden="true" size={18} />Area</button>
								{/if}

								<button aria-checked={ink.tool === 'text'} class="{ROW} {ink.tool === 'text' ? 'bg-(--ask-pill-active)' : ''}" data-testid="ask-tool-text" disabled={!ready} onclick={() => pick('text')} role="menuitemradio" type="button"><TextTIcon aria-hidden="true" size={18} />Text note</button>
							{/if}

							{#if tier !== 'full'}
								{@render swatches()}
								{@render widths()}
							{/if}

							<button class={ROW} data-testid="ask-undo" role="menuitem" disabled={!ink.canUndo} onclick={() => ink.undo()} type="button"><ArrowUUpLeftIcon aria-hidden="true" size={18} />Undo<span class="ml-auto text-(--ask-pill-muted)">⌘Z</span></button>
							<button class={ROW} data-testid="ask-redo" role="menuitem" disabled={!ink.canRedo} onclick={() => ink.redo()} type="button"><ArrowUUpRightIcon aria-hidden="true" size={18} />Redo<span class="ml-auto text-(--ask-pill-muted)">⇧⌘Z</span></button>
							<button class={ROW} data-testid="ask-bin" role="menuitem" disabled={!hasMarks && !pending} onclick={bin} type="button"><TrashIcon aria-hidden="true" size={18} />{ink.selected ? 'Delete the picked mark' : !hasMarks && pending ? 'Drop the picked block' : 'Clear all marks'}</button>
						</div>
					{/if}
				</span>
			{/if}

			{#if draw || onwhole}
				{#if tier === 'full'}
					<AskPillButton disabled={addOff} label="Add to chat" sub={hasMarks ? 'Add these marks as one card' : (wholeLabel ?? 'Ask about all of it')} onclick={addToChat} testid={hasMarks || !onwhole ? 'ask-draw-add' : 'ask-picture-whole'} tabindex={-1} wide edge="end">
						Add to chat
					</AskPillButton>
				{:else}
					<AskPillButton disabled={addOff} label="Add to chat" sub={hasMarks ? 'Add these marks as one card' : (wholeLabel ?? 'Ask about all of it')} onclick={addToChat} testid={hasMarks || !onwhole ? 'ask-draw-add' : 'ask-picture-whole'} tabindex={-1} edge="end">
						<PaperPlaneTiltIcon aria-hidden="true" size={18} />
					</AskPillButton>
				{/if}
			{/if}

			{#if draw}
				<AskPillButton label="Done" sub={hasMarks ? 'Stop marking. Marks not added are dropped (Undo brings them back)' : 'Stop marking and go back to Select'} onclick={done} testid={donetestid} tabindex={-1} edge="end">
					<XIcon aria-hidden="true" size={18} />
				</AskPillButton>
			{/if}
		</div>
	</div>
</div>

{#snippet swatches()}
	<div class="flex items-center gap-1 p-1" role="group" aria-label="Ink">
		{#each ASK_INK.palette as c, i (c)}
			<button aria-checked={ink.colour === c} aria-label={INK_NAMES[i]} class="grid size-8 place-items-center rounded-full outline-none hover:bg-(--ask-pill-hover) focus-visible:ring-2 focus-visible:ring-white/70 max-lg:size-11" data-testid="ask-ink-{i}" onclick={() => { ink.restyle({ colour: c }); menu = null; }} role="menuitemradio" type="button">
				<span class="size-5 rounded-full border {ink.colour === c ? 'border-white ring-2 ring-white/60' : 'border-white/30'}" style:background={c}></span>
			</button>
		{/each}
	</div>
{/snippet}

{#snippet widths()}
	<div class="flex flex-col" role="group" aria-label="Line width">
		{#each WIDTHS as w (w.id)}
			<button aria-checked={ink.thick === w.id} class="{ROW} {ink.thick === w.id ? 'bg-(--ask-pill-active)' : ''}" data-testid="ask-width-{w.id}" onclick={() => { ink.restyle({ thick: w.id }); menu = null; }} role="menuitemradio" type="button">
				<span class="w-6 rounded-full bg-current" style:height="{w.bar}px"></span>{w.label}
			</button>
		{/each}
	</div>
{/snippet}

<style>
	/* a menu fades and settles in 120 ms: contained motion only (DESIGN.md), nothing that bounces */
	.ask-pill-menu {
		animation: ask-pill-menu-in 120ms ease-out;
		transform-origin: bottom center;
	}

	@keyframes ask-pill-menu-in {
		from {
			opacity: 0;
			transform: translateY(2px) scale(0.98);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.ask-pill-menu {
			animation: none;
		}
	}
</style>
