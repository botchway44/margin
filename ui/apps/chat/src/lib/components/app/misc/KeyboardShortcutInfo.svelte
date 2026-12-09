<script lang="ts">
	import { ArrowBigUp } from '@lucide/svelte';
	import { ICON_CLASS_DEFAULT } from '#lib/constants/index.ts';

	interface Props {
		keys: string[];
		variant?: 'default' | 'destructive';
		class?: string;
		/** Shown always, where it is not a hover hint (a list of shortcuts, a sidebar row on a pointer device). */
		visible?: boolean;
	}

	let { class: className = '', keys, variant = 'default', visible = false }: Props = $props();

	let baseClasses =
		'px-1 pointer-events-none inline-flex select-none items-center gap-0.5 font-sans text-md font-medium transition-opacity -my-1';
	let variantClasses = $derived(
		variant === 'destructive' ? 'text-destructive' : 'text-muted-foreground'
	);

	// the Mac's own symbols; anything else is the key itself
	const GLYPHS: Record<string, string> = { alt: '⌥', cmd: '⌘', down: '↓', up: '↑' };
</script>

<kbd class="{baseClasses} {visible ? 'opacity-100' : 'opacity-0'} {variantClasses} {className}" data-testid="shortcut-keys">
	{#each keys as key, index (index)}
		{#if key === 'shift'}
			<ArrowBigUp
				class="{ICON_CLASS_DEFAULT} {variant === 'destructive' ? 'text-destructive' : ''} -mr-1"
			/>
		{:else if GLYPHS[key]}
			<span class={variant === 'destructive' ? 'text-destructive' : ''}>{GLYPHS[key]}</span>
		{:else}
			{key.toUpperCase()}
		{/if}

		{#if index < keys.length - 1}
			<span> </span>
		{/if}
	{/each}
</kbd>
