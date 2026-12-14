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
	import { askAboutRange, askAboutSelection } from '#lib/services/ask.service.ts';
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
	let bar = $state<HTMLDivElement>();
	let pointerDown = false;
	let frame = 0;

	function refresh() {
		cancelAnimationFrame(frame);
		frame = requestAnimationFrame(() => {
			if (pointerDown) return; // while a drag is going the bar waits

			const found = read();

			range = found.ok ? found.range : null;
		});
	}

	const left = $derived.by(() => {
		if (!range) return 0;

		const width = bar?.offsetWidth ?? 96;
		const middle = (range.rect.left + range.rect.right) / 2 - width / 2;

		return Math.min(Math.max(EDGE, middle), window.innerWidth - width - EDGE);
	});
	// above the words; below them when there is no room above
	const top = $derived(
		range
			? range.rect.top - BAR_HEIGHT - GAP >= EDGE
				? range.rect.top - BAR_HEIGHT - GAP
				: range.rect.bottom + GAP
			: 0
	);

	async function pin() {
		const current = range;

		if (!current) return;

		range = null;
		window.getSelection()?.removeAllRanges();

		if ('quoted' in current && 'id' in current) await askAboutRange(current);
		else await pinRange(current);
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

{#if range}
	<!-- the bar keeps the selection: pressing it must not move focus off the words -->
	<div
		bind:this={bar}
		style:left="{left}px"
		style:top="{top}px"
		aria-label={mode === 'ask' ? 'Ask about the selected words' : 'Selected words'}
		class="matte-float fixed z-50 flex h-11 items-center rounded-xl border px-1"
		data-testid="selection-bar"
		onmousedown={(event) => event.preventDefault()}
		role="toolbar"
		tabindex="-1"
	>
		<button
			class="inline-flex h-11 min-w-11 items-center gap-2 rounded-lg px-3 text-body-sm font-medium hover:bg-muted"
			data-testid={mode === 'ask' ? 'selection-ask' : 'selection-pin'}
			onclick={pin}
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
