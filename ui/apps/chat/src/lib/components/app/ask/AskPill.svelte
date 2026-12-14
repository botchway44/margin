<script lang="ts">
	/**
	 * The Ask pill (docs/plans/ask-pill.md): ONE compact, dark, floating toolbar for everything done on a picture, a PDF page, or a still of the panel. Left to right: Select,
	 * Area, Pen, Shapes (a small menu above it: Line, Arrow, Rectangle, Ellipse, Step), Text, the ink, the line width, Undo, Redo, the bin, Add to chat and Done. It floats near
	 * the bottom of the surface, over the content and never over the chat. Each menu (Shapes, ink, width) is one small menu at a time; Escape closes the menu, then leaves the tool.
	 * The surface says what it can do: a text surface that has no still yet gets Select and Area only; the other tools come once the still is on. On a narrow surface the ink and
	 * the width fold into one Style menu, and the pill wraps rather than grow wider than its surface. "Add to chat" adds the marks as ONE card; with no marks it asks about the whole
	 * picture (or page) where the surface can, and is off where it cannot. Every button has a name for a screen reader and a tip; touch widths get 44 px targets.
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
	import XIcon from 'phosphor-svelte/lib/XIcon';
	import { tick } from 'svelte';
	import { toast } from 'svelte-sonner';

	interface Props {
		ink: AskInk;
		/** the surface is ready to be asked about (its picture is decoded, its page drawn) */
		ready: boolean;
		/** Area is offered (a surface of words, a picture, a page) */
		area?: boolean;
		/** the drawing tools are offered: Pen, Shapes, Text, ink, width, Undo, Redo, bin, Done. False for a text surface that has no still yet. */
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
	}

	let { area = true, draw = true, float = 'sticky', hidden = false, donetestid = 'ask-done', ink, onadd, ondone, ontool, onwhole, ready, selectHint = 'Look at it and scroll as usual', wholeLabel }: Props = $props();

	type Menu = 'colour' | 'shape' | 'style' | 'width';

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
	const NARROW = 520;
	/** the button each menu belongs to: focus goes back to it when Escape closes the menu */
	const OWNER: Record<Menu, string> = { colour: 'ask-ink', shape: 'ask-tool-shape', style: 'ask-style', width: 'ask-width' };

	let menu = $state<Menu | null>(null);
	let room = $state(0);
	let tall = $state(0);
	let bar = $state<HTMLElement>();
	const compact = $derived(room > 0 && room < NARROW);
	/** a pill that wraps into rows would cover a small picture: it then sits in the flow under it (as a slim strip) instead of floating over it */
	const inFlow = $derived(float === 'strip' || (float === 'sticky' && tall > 56));
	const shapeNow = $derived(SHAPES.find((s) => s.id === ink.shape) ?? SHAPES[2]);
	const ShapeIcon = $derived(shapeNow.Icon);
	const shapeOn = $derived(isShapeTool(ink.tool) || ink.tool === 'step');
	const inkName = $derived(INK_NAMES[ASK_INK.palette.findIndex((c) => c === ink.colour)] ?? 'Ink');
	const hasMarks = $derived(ink.has);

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
		const had = ink.selected !== null;
		const gone = ink.remove();

		if (gone === 0) return;

		toast.info(had ? 'Mark removed.' : `${gone} ${gone === 1 ? 'mark' : 'marks'} cleared.`, { action: { label: 'Undo', onClick: () => ink.undo() } });
	}

	function addToChat() {
		menu = null;

		if (hasMarks) onadd();
		else onwhole?.();
	}

	function keydown(event: KeyboardEvent) {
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

		if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;

		// one stop in the toolbar: Left and Right move between the buttons
		const buttons = [...(bar?.querySelectorAll<HTMLButtonElement>('button[data-testid]:not(:disabled):not([role^=menuitem]):not([role=radio])') ?? [])];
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

	// a menu is kept inside its surface: it opens centred on (or left of) its button and is slid back in when that would put it past the surface's edge
	$effect(() => {
		if (!menu) return;

		void tick().then(() => {
			const el = bar?.querySelector<HTMLElement>('[data-testid$="-menu"]');
			const dock = bar?.closest<HTMLElement>('[data-testid="ask-pill-dock"]');

			if (!el || !dock) return;

			el.style.translate = '0px';
			el.style.top = '';
			el.style.bottom = '';
			el.style.marginTop = '';
			el.style.marginBottom = '';

			// no room above inside what clips it (a short panel): the menu opens below the pill instead
			let clip: HTMLElement | null = dock.parentElement;

			while (clip && !/(auto|scroll|hidden|clip)/.test(getComputedStyle(clip).overflowY)) clip = clip.parentElement;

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
		});
	});

	// leaving the drawing tools (a text surface dropped its still) closes a menu that belongs to them
	$effect(() => {
		if (!draw) menu = null;
	});

	const MENU = 'absolute bottom-full z-30 mb-2 rounded-xl border border-(--ask-pill-edge) bg-(--ask-pill-bg) p-1 text-(--ask-pill-fg) shadow-(--elevation-raised) ask-pill-menu';
	const ROW = 'flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-body-sm outline-none hover:bg-(--ask-pill-hover) focus-visible:ring-2 focus-visible:ring-white/70 max-lg:min-h-11';
</script>

<div class="pointer-events-none z-20 flex w-full items-start justify-center px-2 {inFlow ? 'relative shrink-0 py-1.5' : float === 'sticky' ? 'sticky bottom-3 h-0' : 'absolute inset-x-0 bottom-3'} {hidden ? 'invisible' : ''}" data-testid="ask-pill-dock">
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div
		bind:clientHeight={tall}
		bind:clientWidth={room}
		class="pointer-events-auto flex w-fit max-w-full flex-wrap items-center justify-center gap-0.5 rounded-[1.375rem] border border-(--ask-pill-edge) bg-(--ask-pill-bg) p-1 shadow-(--elevation-raised) {float === 'sticky' && !inFlow ? '-translate-y-full' : ''}"
		data-testid="ask-pill"
	>
		<div bind:this={bar} aria-label="Marking tools" class="contents" onkeydown={keydown} role="toolbar" tabindex="-1">
			<AskPillButton active={ink.tool === 'select'} label="Select element" pressed={ink.tool === 'select'} sub={selectHint} onclick={() => pick('select')} testid="ask-tool-select" tabindex={ink.tool === 'select' ? 0 : -1}>
				<CursorIcon aria-hidden="true" size={18} />
			</AskPillButton>

			{#if area}
				<AskPillButton active={ink.tool === 'area'} label="Area" pressed={ink.tool === 'area'} sub="Drag a box round a part to ask about it" onclick={() => pick('area')} testid="ask-tool-area" tabindex={ink.tool === 'area' ? 0 : -1} disabled={!ready}>
					<SelectionIcon aria-hidden="true" size={18} />
				</AskPillButton>
			{/if}

			{#if draw}
				<AskPillButton active={ink.tool === 'draw'} label="Pen" pressed={ink.tool === 'draw'} sub="Draw freehand" onclick={() => pick('draw')} testid="ask-tool-draw" tabindex={ink.tool === 'draw' ? 0 : -1} disabled={!ready}>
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

				<AskPillButton active={ink.tool === 'text'} label="Text note" pressed={ink.tool === 'text'} sub="Type a short label on the picture" onclick={() => pick('text')} testid="ask-tool-text" tabindex={ink.tool === 'text' ? 0 : -1} disabled={!ready}>
					<TextTIcon aria-hidden="true" size={18} />
				</AskPillButton>

				{#if compact}
					<span class="relative inline-flex">
						<AskPillButton expanded={menu === 'style'} haspopup label="Ink and line width" quiet={menu === 'style'} sub="Colour and thickness" onclick={() => toggle('style')} testid="ask-style" tabindex={-1}>
							<span class="size-4 rounded-full border border-white/40" style:background={ink.colour}></span>
						</AskPillButton>

						{#if menu === 'style'}
							<div class="{MENU} left-1/2 -translate-x-1/2" aria-label="Ink and line width" data-testid="ask-style-menu" role="group">
								{@render swatches()}
								{@render widths()}
							</div>
						{/if}
					</span>
				{:else}
					<span class="relative inline-flex">
						<AskPillButton expanded={menu === 'colour'} haspopup label="Ink color" quiet={menu === 'colour'} sub={inkName} onclick={() => toggle('colour')} testid="ask-ink" tabindex={-1}>
							<span class="size-4 rounded-full border border-white/40" data-testid="ask-ink-swatch" style:background={ink.colour}></span>
						</AskPillButton>

						{#if menu === 'colour'}
							<div class="{MENU} left-1/2 -translate-x-1/2" aria-label="Ink color" data-testid="ask-ink-menu" role="group">
								{@render swatches()}
							</div>
						{/if}
					</span>

					<span class="relative inline-flex">
						<AskPillButton expanded={menu === 'width'} haspopup label="Line width" quiet={menu === 'width'} sub={WIDTHS.find((w) => w.id === ink.thick)?.label} onclick={() => toggle('width')} testid="ask-width" tabindex={-1}>
							<span class="w-4 rounded-full bg-current" style:height="{WIDTHS.find((w) => w.id === ink.thick)?.bar ?? 4}px"></span>
						</AskPillButton>

						{#if menu === 'width'}
							<div class="{MENU} left-1/2 -translate-x-1/2" aria-label="Line width" data-testid="ask-width-menu" role="group">
								{@render widths()}
							</div>
						{/if}
					</span>
				{/if}

				<AskPillButton disabled={!ink.canUndo} label="Undo" sub="Take back the last mark ⌘Z" onclick={() => ink.undo()} testid="ask-undo" tabindex={-1}>
					<ArrowUUpLeftIcon aria-hidden="true" size={18} />
				</AskPillButton>

				<AskPillButton disabled={!ink.canRedo} label="Redo" sub="Bring it back ⇧⌘Z" onclick={() => ink.redo()} testid="ask-redo" tabindex={-1}>
					<ArrowUUpRightIcon aria-hidden="true" size={18} />
				</AskPillButton>

				<AskPillButton disabled={!hasMarks} label="Delete" sub={ink.selected ? 'Delete the picked mark' : 'Clear all the marks'} onclick={bin} testid="ask-bin" tabindex={-1}>
					<TrashIcon aria-hidden="true" size={18} />
				</AskPillButton>
			{/if}

			{#if draw || onwhole}
				<AskPillButton disabled={!ready || (!hasMarks && !onwhole)} label="Add to chat" sub={hasMarks ? 'Add these marks as one card' : (wholeLabel ?? 'Ask about all of it')} onclick={addToChat} testid={hasMarks || !onwhole ? 'ask-draw-add' : 'ask-picture-whole'} tabindex={-1} wide>
					Add to chat
				</AskPillButton>
			{/if}

			{#if draw}
				<AskPillButton label="Done" sub="Stop marking and go back to Select" onclick={() => (ondone ? ondone() : pick('select'))} testid={donetestid} tabindex={-1}>
					<XIcon aria-hidden="true" size={18} />
				</AskPillButton>
			{/if}
		</div>
	</div>
</div>

{#snippet swatches()}
	<div class="flex items-center gap-1 p-1" role="radiogroup" aria-label="Ink">
		{#each ASK_INK.palette as c, i (c)}
			<button aria-checked={ink.colour === c} aria-label={INK_NAMES[i]} class="grid size-8 place-items-center rounded-full outline-none hover:bg-(--ask-pill-hover) focus-visible:ring-2 focus-visible:ring-white/70 max-lg:size-11" data-testid="ask-ink-{i}" onclick={() => { ink.restyle({ colour: c }); menu = null; }} role="radio" type="button">
				<span class="size-5 rounded-full border {ink.colour === c ? 'border-white ring-2 ring-white/60' : 'border-white/30'}" style:background={c}></span>
			</button>
		{/each}
	</div>
{/snippet}

{#snippet widths()}
	<div class="flex flex-col" role="radiogroup" aria-label="Line width">
		{#each WIDTHS as w (w.id)}
			<button aria-checked={ink.thick === w.id} class="{ROW} {ink.thick === w.id ? 'bg-(--ask-pill-active)' : ''}" data-testid="ask-width-{w.id}" onclick={() => { ink.restyle({ thick: w.id }); menu = null; }} role="radio" type="button">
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
