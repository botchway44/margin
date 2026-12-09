<script lang="ts">
	/**
	 * Pins or unpins a found chat right in the results, so it is kept without opening it first. A phone-width tap
	 * target is 44px. Pressing it never opens the row it sits in. Shared by the Search dialog and the Search page.
	 */
	import { ICON_CLASS_SM } from '#lib/constants/index.ts';
	import { Pin, PinOff } from '@lucide/svelte';

	interface Props {
		/** when it shows: a pinned chat always, any other as the row asks (hover, chosen) */
		class?: string;
		onToggle: () => Promise<void>;
		pinned: boolean;
	}

	let { class: className = '', onToggle, pinned }: Props = $props();
</script>

<span
	aria-label={pinned ? 'Unpin conversation' : 'Pin conversation'}
	class="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-opacity hover:text-foreground max-md:size-11 {className}"
	data-pinned={pinned ? 'true' : 'false'}
	data-testid="search-pin"
	onclick={(event) => {
		event.stopPropagation();
		void onToggle();
	}}
	onkeydown={(event) => {
		// Enter and Space press the pin, not the row; Escape and the arrows stay the dialog's
		if (event.key === 'Enter' || event.key === ' ') {
			event.stopPropagation();
			event.preventDefault();
			void onToggle();
		}
	}}
	role="button"
	tabindex={-1}
>
	{#if pinned}<PinOff class={ICON_CLASS_SM} />{:else}<Pin class={ICON_CLASS_SM} />{/if}
</span>
