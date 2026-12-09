<!--
	The explicit-Save bar: shown ONLY while a setting that keeps a Save (API key, system message, custom JSON and CSS)
	has an edit that is not saved. Sticks to the bottom of the settings pane, where the person is looking, says what
	is unsaved, and has Save and Discard. Everything else saves itself (AGENTS.md, "Settings save themselves").
-->
<script lang="ts">
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { Pencil } from '@lucide/svelte';
	import { fade } from 'svelte/transition';

	interface Props {
		/** The labels of the settings with an unsaved edit. */
		labels: string[];
		onDiscard: () => void;
		onSave: () => void;
	}

	let { labels, onDiscard, onSave }: Props = $props();
</script>

{#if labels.length > 0}
	<div
		transition:fade={{ duration: 150 }}
		class="sticky bottom-0 z-20 -mx-4 mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 border-t bg-background px-4 py-3 pb-[max(0.75rem,var(--safe-area-bottom,0px))]"
		data-testid="settings-unsaved-bar"
	>
		<Pencil class="size-icon-md shrink-0 text-primary" />

		<div class="min-w-0 flex-1">
			<p class="text-body-sm font-medium">Unsaved changes</p>

			<p class="truncate text-caption text-muted-foreground">{labels.join(', ')}</p>
		</div>

		<Button class="min-h-11 lg:min-h-9" data-testid="settings-unsaved-discard" onclick={onDiscard} variant="outline">
			Discard
		</Button>

		<Button class="min-h-11 lg:min-h-9" data-testid="settings-unsaved-save" onclick={onSave}>Save</Button>
	</div>
{/if}
