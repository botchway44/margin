<script lang="ts">
	/**
	 * One urgent update that waits for the person (C-204): a bold title, two lines of summary, "From <task> · 2 h ago", the "Urgent" pill (attention
	 * tone, never red: red is for failures) and ONE primary button, Open. Done and Later are quiet icons. The whole card opens it (a stretched,
	 * mouse-only layer behind the buttons); the Open button stays the keyboard and screen-reader target.
	 */
	import * as Tooltip from '@ggml-org/llama-ui/ui/tooltip';
	import ActionButton from '#lib/components/app/misc/ActionButton.svelte';
	import StatusActions from '#lib/components/app/misc/StatusActions.svelte';
	import type { UpdateItem } from '#lib/services/updates.service.ts';
	import { ago } from '#lib/utils/watcher-text.ts';
	import BellIcon from 'phosphor-svelte/lib/BellIcon';
	import CheckIcon from 'phosphor-svelte/lib/CheckIcon';
	import ClockIcon from 'phosphor-svelte/lib/ClockIcon';

	interface Props {
		item: UpdateItem;
		onopen: () => void;
		ondone: () => void;
		onlater: () => void;
	}

	let { item, ondone, onlater, onopen }: Props = $props();

	const icon = 'flex size-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:bg-muted focus-visible:outline-none lg:size-9';
	const summary = $derived((item.body || item.title).replace(/\s+/g, ' ').trim());
</script>

{#snippet buttons()}
	<ActionButton class="min-h-11 rounded-full px-5 lg:min-h-9" data-testid="needs-open" onclick={onopen} size="default" verb="Open" />

	<Tooltip.Root>
		<Tooltip.Trigger aria-label="Done" class={icon} data-testid="needs-done" onclick={ondone} type="button"><CheckIcon size={18} /></Tooltip.Trigger>

		<Tooltip.Content class="z-9999"><span>Done: takes it off this list without opening it</span></Tooltip.Content>
	</Tooltip.Root>

	<Tooltip.Root>
		<Tooltip.Trigger aria-label="Later" class={icon} data-testid="needs-later" onclick={onlater} type="button"><ClockIcon size={18} /></Tooltip.Trigger>

		<Tooltip.Content class="z-9999"><span>Later: hides it until tomorrow morning</span></Tooltip.Content>
	</Tooltip.Root>
{/snippet}

<article class="group relative flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-5 transition-colors hover:bg-muted/50 focus-within:bg-muted/50" data-testid="needs-card" id="needs-{item.id}">
	<button aria-hidden="true" class="absolute inset-0 cursor-pointer focus:outline-none" data-testid="needs-card-open" onclick={onopen} tabindex="-1" type="button"></button>

	<div class="pointer-events-none relative min-w-0 basis-full md:flex-1 md:basis-0">
		<h3 class="text-body font-semibold">{item.title}</h3>

		<p class="mt-0.5 line-clamp-2 text-body-sm text-muted-foreground">{summary}</p>

		<span class="mt-1.5 inline-block max-w-full truncate rounded-full bg-muted px-2.5 py-0.5 align-middle text-caption text-muted-foreground" data-testid="needs-meta">From {item.jobName} · {ago(item.time, Math.floor(Date.now() / 1000))}</span>
	</div>

	<StatusActions actions={buttons} status={{ icon: BellIcon, text: 'Urgent', tone: 'attention' }} />
</article>
