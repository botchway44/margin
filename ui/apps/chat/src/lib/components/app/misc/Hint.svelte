<script lang="ts">
	/**
	 * THE one tooltip for something that is not a button of its own (a status pill, a dot): it shows the STATE in words on hover and keyboard focus
	 * of its row. It is a plain span, so it can sit inside a row button without nesting buttons. Touch has no hover, so the same words are read out
	 * (sr-only) and the row's own detail line says the rest. For a real icon-only button use Tooltip.Trigger directly.
	 */
	import * as Tooltip from '@ggml-org/llama-ui/ui/tooltip';
	import type { Snippet } from 'svelte';

	interface Props {
		text: string;
		class?: string;
		testid?: string;
		children: Snippet;
	}

	let { children, class: className = '', testid, text }: Props = $props();
</script>

<Tooltip.Root>
	<Tooltip.Trigger>
		{#snippet child({ props })}
			<span {...props} class={className} data-hint={text} data-testid={testid}>{@render children()}</span><span class="sr-only">. {text}</span>
		{/snippet}
	</Tooltip.Trigger>

	<Tooltip.Content class="z-9999"><span>{text}</span></Tooltip.Content>
</Tooltip.Root>
