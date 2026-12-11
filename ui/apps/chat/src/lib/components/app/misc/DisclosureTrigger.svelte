<script lang="ts">
	/**
	 * The header of a Collapsible section: what the section is at the left (the title, its count, a short note), the fold chevron at the FAR RIGHT of the row
	 * (a DisclosureChevron, the same icon as the Home folds). The whole row is the button, so the hit area is the row (at least 44px tall on touch, 32px on a
	 * desktop pointer) and `aria-expanded` comes from the Collapsible. Use it inside a `Collapsible.Root` instead of putting a chevron before the title.
	 */
	import DisclosureChevron from './DisclosureChevron.svelte';
	import * as Collapsible from '@ggml-org/llama-ui/ui/collapsible';
	import { cn } from '@ggml-org/llama-ui/utils';
	import type { Snippet } from 'svelte';

	interface Props {
		/** layout of the row: padding, rounding, text size; the base is a full-width left-aligned flex row */
		class?: string;
		children: Snippet;
		testid?: string;
		/** a label for a trigger whose text is not enough on its own */
		label?: string;
	}

	let { children, class: className = '', label, testid }: Props = $props();
</script>

<Collapsible.Trigger aria-label={label} class={cn('group/disclosure flex min-h-11 w-full cursor-pointer items-center gap-2 text-left transition-colors lg:min-h-8', className)} data-testid={testid ?? 'disclosure-trigger'}>
	{@render children()}

	<span class="ml-auto flex shrink-0 items-center pl-1 text-muted-foreground"><DisclosureChevron /></span>
</Collapsible.Trigger>
