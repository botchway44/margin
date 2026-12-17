<script lang="ts">
	/** One folder row of the Files browser: a folder icon, its name, how old it is, and a chevron. Picking it goes into the folder (it does not expand in place). */
	import RevealButton from './RevealButton.svelte';
	import { LIST_ROW_CLASS, ROW_AFFORDANCE_CLASS } from '#lib/constants/css-classes.constants.ts';
	import { revealable } from '#lib/services/reveal.service.ts';
	import { displayName, revealLabel } from '#lib/utils/files-path.ts';
	import { age } from '#lib/utils/panel-home.svelte.ts';
	import CaretRightIcon from 'phosphor-svelte/lib/CaretRightIcon';
	import ClockCounterClockwiseIcon from 'phosphor-svelte/lib/ClockCounterClockwiseIcon';
	import FolderIcon from 'phosphor-svelte/lib/FolderIcon';

	/** `rel`: the folder's path inside the chat's folder; `note`: a line in place of its age (the "Earlier files" row); `earlier`: draws the clock, not a folder; `open`: the folder's `@chat/<id>/<rel>` id for Show in Finder (none for "Earlier files") */
	let { earlier = false, modified = 0, name, note = '', onopen, open = '', rel, tabindex = 0 }: { earlier?: boolean; modified?: number; name: string; note?: string; onopen: () => void; open?: string; rel: string; tabindex?: number } = $props();

	const shown = $derived(open !== '' && revealable(open));
</script>

<div class="group/reveal relative">
	<button class="flex w-full min-w-0 items-center gap-2.5 text-left {shown ? 'pr-12' : ''} {LIST_ROW_CLASS}" data-rel={rel} data-testid="side-dir" onclick={onopen} {tabindex} type="button">
		<span class="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted">
			{#if earlier}<ClockCounterClockwiseIcon size={16} />{:else}<FolderIcon size={16} weight="fill" />{/if}
		</span>

		<span class="min-w-0 flex-1">
			<span class="block truncate text-body-sm [unicode-bidi:isolate]" dir="auto" title={name}>{displayName(name)}</span>

			<span class="block truncate text-caption text-muted-foreground">{note || age(modified)}</span>
		</span>

		<CaretRightIcon aria-hidden="true" class={ROW_AFFORDANCE_CLASS} size={14} />
	</button>

	{#if open}<RevealButton label={revealLabel(name, 'folder')} {open} {tabindex} />{/if}
</div>
