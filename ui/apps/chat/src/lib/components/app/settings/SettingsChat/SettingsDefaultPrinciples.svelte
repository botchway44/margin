<!--
	Under the System Message field: says that the built-in default principles are what the assistant
	gets while the field is empty, and lets the person go back to them. Used by both settings layouts.
-->
<script lang="ts">
	import { RotateCcw } from '@lucide/svelte';
	import { defaultPrinciplesText, ensureLearningMemory } from '#lib/services/learning-memory.ts';
	import { principlesLine } from '#lib/utils/default-principles.ts';

	interface Props {
		custom: string;
		onReset: () => void;
	}

	let { custom, onReset }: Props = $props();
	let defaultText = $state(defaultPrinciplesText());

	$effect(() => {
		void ensureLearningMemory().then(() => (defaultText = defaultPrinciplesText()));
	});

	const line = $derived(principlesLine(custom, defaultText));
</script>

{#if line.text}
	<div class="flex items-start gap-2 px-4 py-2 text-caption text-muted-foreground md:px-0" data-testid="default-principles">
		<p class="flex-1" data-testid="default-principles-line">{line.text}</p>

		{#if line.canReset}
			<button
				class="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-md px-2 text-foreground underline-offset-2 hover:underline md:min-h-0"
				data-testid="default-principles-reset"
				onclick={onReset}
				type="button"
			>
				<RotateCcw class="size-icon-sm" />
				Use the default
			</button>
		{/if}
	</div>
{/if}
