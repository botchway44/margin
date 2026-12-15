<script lang="ts">
	/**
	 * The small bar above selected words (docs/plans/pins.md section 4, annotate.md 8.1): ONE bar for the whole chat, so every message, tool result and run step
	 * behaves the same. `mode="pin"` (the chat) holds Pin; `mode="ask"` (the side panel: files, logs; select and ask) holds Ask about this. Both read the SAME
	 * helper (utils/selection/text-range.ts), the same position code and the same 44px bar.
	 * The bar shows only for a selection inside ONE part (utils/selection/text-range.ts); a selection across two parts shows no bar (the keyboard
	 * shortcut says why). Solid, with the icon AND the word, 44px tall.
	 */
	import KeyboardShortcutInfo from '#lib/components/app/misc/KeyboardShortcutInfo.svelte';
	import { shortcutKeys } from '#lib/constants/shortcut-registry.ts';
	import { pinRange } from '#lib/services/pin-hand.service.ts';
	import { onShortcut } from '#lib/shortcuts.ts';
	import { askAboutSelection } from '#lib/services/ask.service.ts';
	import { askFloat } from '#lib/stores/ask-float.svelte.ts';
	import type { EdgeRect } from '#lib/utils/ask/line-rects.ts';
	import { place } from '#lib/utils/ask/float-place.ts';
	import {
		type AskRange,
		askRangeFromSelection,
		type PinRange,
		rangeFromSelection,
		REFUSAL_TEXT
	} from '#lib/utils/selection/text-range.ts';
	import ChatCircleTextIcon from 'phosphor-svelte/lib/ChatCircleTextIcon';
	import PushPinIcon from 'phosphor-svelte/lib/PushPinIcon';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';

	const BAR_HEIGHT = 44;
	const GAP = 8;
	const EDGE = 8;

	interface Props {
		mode?: 'ask' | 'pin';
	}

	let { mode = 'pin' }: Props = $props();

	const read = () =>
		mode === 'ask' ? askRangeFromSelection(window.getSelection()) : rangeFromSelection(window.getSelection());
	const shortcutId = $derived(mode === 'ask' ? 'ask-selection' : 'pin-selection');

	let range = $state<AskRange | PinRange | null>(null);
	/** ask mode: the last line of the selection (the pill hangs at its end) */
	let end = $state<EdgeRect | null>(null);
	/** ask mode: what the pill sits in (the panel); words out of it hide the pill */
	let room = $state<EdgeRect>({ bottom: 0, left: 0, right: 0, top: 0 });
	let bar = $state<HTMLDivElement>();
	let pointerDown = false;
	let frame = 0;

	function refresh() {
		cancelAnimationFrame(frame);
		frame = requestAnimationFrame(() => {
			if (pointerDown) return; // while a drag is going the bar waits

			const found = read();

			range = found.ok && !(mode === 'ask' && askFloat.target) ? found.range : null;

			if (mode === 'ask' && range) {
				const live = window.getSelection();
				const rects = live && live.rangeCount > 0 ? [...live.getRangeAt(0).getClientRects()].filter((r) => r.width > 0 && r.height > 0) : [];
				const last = rects.reduce<DOMRect | null>((a, r) => (!a || r.bottom > a.bottom + 2 || (Math.abs(r.bottom - a.bottom) <= 2 && r.right > a.right) ? r : a), null);
				const panel = document.querySelector('[data-testid="side-panel"]')?.getBoundingClientRect();

				end = last ? { bottom: last.bottom, left: last.left, right: last.right, top: last.top } : null;
				room = panel ? { bottom: panel.bottom, left: panel.left, right: panel.right, top: panel.top } : { bottom: window.innerHeight, left: 0, right: window.innerWidth, top: 0 };
			}
		});
	}

	/** ask mode: 8 px under the end of the selection, hanging 24 px left of it; above when there is no room (utils/ask/float-place.ts) */
	const asked = $derived(mode === 'ask' && range && end ? place({ anchor: end, frame: room, size: { h: bar?.offsetHeight ?? 36, w: bar?.offsetWidth ?? 190 }, x: end.right - 24 }) : null);
	const left = $derived.by(() => {
		if (asked) return asked.x;

		if (!range) return 0;

		const width = bar?.offsetWidth ?? 96;
		const middle = (range.rect.left + range.rect.right) / 2 - width / 2;

		return Math.min(Math.max(EDGE, middle), window.innerWidth - width - EDGE);
	});
	// above the words; below them when there is no room above
	const top = $derived(
		asked
			? asked.y
			: range
			? range.rect.top - BAR_HEIGHT - GAP >= EDGE
				? range.rect.top - BAR_HEIGHT - GAP
				: range.rect.bottom + GAP
			: 0
	);

	async function pin() {
		const current = range;

		if (!current) return;

		range = null;

		// ask: the words open the comment popover (the selection is put in it, not sent anywhere)
		if ('quoted' in current && 'id' in current) {
			askAboutSelection();

			return;
		}

		window.getSelection()?.removeAllRanges();
		await pinRange(current);
	}

	onMount(() => {
		const down = () => (pointerDown = true);
		const up = () => {
			pointerDown = false;
			refresh();
		};
		const act = () => {
			// the key and the desktop menu item share one handler (services/ask.service.ts)
			if (mode === 'ask') {
				range = null;

				return askAboutSelection();
			}

			const found = rangeFromSelection(window.getSelection());

			if (found.ok) {
				const taken = found.range;

				window.getSelection()?.removeAllRanges();
				range = null;
				void pinRange(taken);

				return;
			}

			// nothing selected: the key is not ours here; a selection that cannot be pinned says why
			if (found.reason === 'empty') return false;

			toast.info(REFUSAL_TEXT[found.reason]);
		};
		const stop = mode === 'ask' ? onShortcut('ask-selection', act) : onShortcut('pin-selection', act);

		// Esc with the pill showing drops the selection (the popover's own Esc has been handled before this one)
		const escape = (event: KeyboardEvent) => {
			if (mode !== 'ask' || event.key !== 'Escape' || !range || askFloat.target) return;

			window.getSelection()?.removeAllRanges();
			range = null;
		};

		window.addEventListener('keydown', escape);
		document.addEventListener('selectionchange', refresh);
		window.addEventListener('pointerdown', down, true);
		window.addEventListener('pointerup', up, true);
		window.addEventListener('pointercancel', up, true);
		window.addEventListener('keyup', refresh);
		window.addEventListener('scroll', refresh, true);
		window.addEventListener('resize', refresh);

		return () => {
			stop();
			cancelAnimationFrame(frame);
			window.removeEventListener('keydown', escape);
			document.removeEventListener('selectionchange', refresh);
			window.removeEventListener('pointerdown', down, true);
			window.removeEventListener('pointerup', up, true);
			window.removeEventListener('pointercancel', up, true);
			window.removeEventListener('keyup', refresh);
			window.removeEventListener('scroll', refresh, true);
			window.removeEventListener('resize', refresh);
		};
	});
</script>

{#if range && !asked?.hidden}
	<!-- the bar keeps the selection: pressing it must not move focus off the words -->
	<div
		bind:this={bar}
		style:left="{left}px"
		style:top="{top}px"
		aria-label={mode === 'ask' ? 'Ask about the selected words' : 'Selected words'}
		class="matte-float fixed z-50 flex items-center border {mode === 'ask' ? 'ask-pill-in h-9 rounded-full px-1 max-lg:h-11' : 'h-11 rounded-xl px-1'}"
		data-testid="selection-bar"
		onmousedown={(event) => event.preventDefault()}
		role="toolbar"
		tabindex="-1"
	>
		<button
			class="inline-flex min-w-11 items-center gap-2 text-body-sm font-medium hover:bg-muted {mode === 'ask' ? 'h-9 rounded-full px-3 max-lg:h-11' : 'h-11 rounded-lg px-3'}"
			data-testid={mode === 'ask' ? 'selection-ask' : 'selection-pin'}
			onclick={pin}
			tabindex={mode === 'ask' ? -1 : 0}
			type="button"
		>
			{#if mode === 'ask'}
				<ChatCircleTextIcon aria-hidden="true" size={16} />

				Ask about this
			{:else}
				<PushPinIcon aria-hidden="true" size={16} />

				Pin
			{/if}

			<KeyboardShortcutInfo
				class="max-md:hidden [@media(hover:none)]:hidden"
				keys={shortcutKeys(shortcutId)}
				visible
			/>
		</button>
	</div>
{/if}

<style>
	/* the pill fades in 120 ms: contained motion only */
	.ask-pill-in {
		animation: ask-pill-in 120ms ease-out;
	}

	@keyframes ask-pill-in {
		from {
			opacity: 0;
			transform: scale(0.96);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.ask-pill-in {
			animation: none;
		}
	}
</style>
