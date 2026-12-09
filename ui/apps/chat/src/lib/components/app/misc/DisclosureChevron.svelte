<script lang="ts">
	/**
	 * THE fold chevron: one icon (CaretDown, 14px) that turns half a turn when its section is open. Every fold, whether a Home section, a tool group, a log or a
	 * chat block, draws this one icon at the FAR RIGHT of its header (owner, 2026-12-08: "arrow after the title on the far right"). Pass `open` where the caller
	 * owns the state, or leave it out inside a DisclosureTrigger, which turns the icon from the trigger's own `data-state`.
	 */
	import CaretDownIcon from 'phosphor-svelte/lib/CaretDownIcon';

	interface Props {
		open?: boolean;
		class?: string;
		size?: number;
	}

	let { class: className = '', open = false, size = 14 }: Props = $props();
</script>

<CaretDownIcon aria-hidden="true" class="shrink-0 transition-transform motion-reduce:transition-none group-data-[state=open]/disclosure:rotate-180 {open ? 'rotate-180' : ''} {className}" data-testid="disclosure-chevron" {size} />
