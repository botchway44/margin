<script lang="ts">
	/**
	 * The drag handle on the left edge of a panel on the right: drag it, or focus it and use the left and right arrow keys.
	 * `width` is the panel's current width; `onresize` gets each new width while dragging, `onsave` fires when a drag or key
	 * press ends (that is when the width is kept in the settings). A focusable separator is the ARIA pattern for this.
	 */
	import { panelWidthAfterKey } from '#lib/utils/panel-width.ts';
	import { onDestroy } from 'svelte';

	interface Props {
		label: string;
		max: number;
		min: number;
		/** a drag began (true) or ended (false): the live page (a native view that swallows the mouse) steps aside meanwhile */
		ondrag?: (on: boolean) => void;
		/** the pointer is over the handle (true) or left it (false): the live page takes its picture ahead of time */
		onhover?: (on: boolean) => void;
		/** how far (px) the pointer is from where the drag began, reported as it grows: a press that never moves is a click */
		onreach?: (distance: number) => void;
		/** double-click on the handle: back to the standard width */
		onreset?: () => void;
		onresize: (width: number) => void;
		onsave: () => void;
		width: number;
		testid?: string;
	}

	let { label, max, min, ondrag, onhover, onreach, onreset, onresize, onsave, testid = 'panel-handle', width }: Props = $props();

	let dragging = $state(false);
	/** where the panel's right edge is: another panel may sit to its right, so it is read from the panel, not the window */
	let rightEdge = window.innerWidth;
	let startX = 0;

	export function isDragging(): boolean {
		return dragging;
	}

	function start(event: PointerEvent) {
		const handle = event.currentTarget;

		if (!(handle instanceof HTMLElement)) return;

		rightEdge = handle.parentElement?.getBoundingClientRect().right ?? window.innerWidth;
		dragging = true;
		startX = event.clientX;
		ondrag?.(true);
		handle.setPointerCapture(event.pointerId);
	}

	function move(event: PointerEvent) {
		if (!dragging) return;

		onreach?.(Math.abs(event.clientX - startX));
		onresize(rightEdge - event.clientX);
	}

	function end() {
		if (!dragging) return;

		dragging = false;
		ondrag?.(false);
		onsave();
	}

	// the panel closed or this handle went away in the middle of a drag: the drag still ends, or the live page would stay stepped aside for good
	onDestroy(() => {
		if (dragging) ondrag?.(false);

		onhover?.(false);
	});

	function key(event: KeyboardEvent) {
		const next = panelWidthAfterKey(event.key, width);

		if (next === null) return;

		event.preventDefault();
		onresize(next);
		onsave();
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
	aria-label={label}
	aria-orientation="vertical"
	aria-valuemax={max}
	aria-valuemin={min}
	aria-valuenow={width}
	class="group absolute inset-y-0 -left-1.5 z-10 w-3 cursor-col-resize touch-none"
	data-dragging={dragging}
	data-testid={testid}
	ondblclick={() => onreset?.()}
	onkeydown={key}
	onlostpointercapture={end}
	onpointercancel={end}
	onpointerdown={start}
	onpointerenter={() => onhover?.(true)}
	onpointerleave={() => onhover?.(false)}
	onpointermove={move}
	onpointerup={end}
	role="separator"
	tabindex="0"
>
	<div class="mx-auto h-full w-px transition-colors group-hover:bg-foreground/30 group-focus-visible:bg-foreground/50 {dragging ? 'bg-foreground/50' : ''}"></div>
</div>
