<script lang="ts">
	import XIcon from '@lucide/svelte/icons/x';
	import { cn, type WithElementRef } from '../utils';
	import { DIALOG_CLOSE_CLASS } from '../../../constants';
	import { Dialog as DialogPrimitive } from 'bits-ui';
	import type { HTMLAttributes } from 'svelte/elements';

	let {
		children,
		class: className,
		ref = $bindable(null),
		showCloseButton = true,
		...restProps
	}: WithElementRef<HTMLAttributes<HTMLDivElement>> & {
		showCloseButton?: boolean;
	} = $props();
</script>

<!--
	Header is `sticky`, so it stays at the top while the dialog body scrolls. The close
	button lives here (not in the body) so it sticks together with the title. `sticky`
	makes it the containing block, so the close can be absolutely placed at its corner.
-->
<div
	bind:this={ref}
	class={cn(
		'flex flex-col gap-2 text-center sm:text-left sticky top-0 z-50 bg-background md:bg-transparent',
		// the title never runs under the close X
		showCloseButton && '[&_[data-slot=dialog-title]]:pr-12',
		className
	)}
	data-slot="dialog-header"
	{...restProps}
>
	{@render children?.()}

	{#if showCloseButton}
		<DialogPrimitive.Close
			class={DIALOG_CLOSE_CLASS}
		>
			<XIcon />

			<span class="sr-only">Close</span>
		</DialogPrimitive.Close>
	{/if}
</div>
