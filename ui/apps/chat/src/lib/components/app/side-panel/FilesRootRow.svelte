<script lang="ts">
	/**
	 * One folder of the chat on the Files "This chat" list (C-497): its label, where it is (`~/...`, never for "Made in this chat"), how Margin treats it, and, when it cannot be opened, why.
	 * Picking the row goes INTO the folder (it does not expand). The row's own menu holds what can be done to it in place: make it the working folder, take it off the project.
	 */
	import * as DropdownMenu from '@ggml-org/llama-ui/ui/dropdown-menu';
	import { LIST_ROW_CLASS, ROW_AFFORDANCE_CLASS } from '#lib/constants/css-classes.constants.ts';
	import type { RootRow } from '#lib/services/chat-roots.service.ts';
	import { displayName, folderProblem } from '#lib/utils/files-path.ts';
	import type { RootActions } from '#lib/utils/files-root-actions.svelte.ts';
	import { accessWords } from '#lib/utils/project-label.ts';
	import CaretRightIcon from 'phosphor-svelte/lib/CaretRightIcon';
	import DotsThreeIcon from 'phosphor-svelte/lib/DotsThreeIcon';
	import FolderIcon from 'phosphor-svelte/lib/FolderIcon';
	import FolderSimpleIcon from 'phosphor-svelte/lib/FolderSimpleIcon';
	import WarningIcon from 'phosphor-svelte/lib/WarningIcon';

	let {
		actions,
		onopen,
		row,
		tabindex = 0
	}: { actions: RootActions; onopen: () => void; row: RootRow; tabindex?: number } = $props();

	/** the section above is already called "Made in this chat": the row says what is in it */
	const name = $derived(row.own ? 'Chat files' : row.label);
	const open = $derived(row.key !== '' && row.status === 'ok');
	const second = $derived(
		row.own
			? 'What I make or download in this chat'
			: open
				? [row.path, row.isCwd ? 'Works without asking in this chat' : row.attached ? accessWords(row.access === 'always' ? 'always' : 'ask') : '']
						.filter((part) => part)
						.join(' · ')
				: [row.path, folderProblem(row.status)].join(' · ')
	);
	const canWork = $derived(!row.isCwd && (row.own || open));
	const canRemove = $derived(row.attached && actions.canTakeOff);
	const hasMenu = $derived(canWork || canRemove);
</script>

<div class="group/reveal relative" data-testid="files-root-item">
	{#if open}
		<button
			class="flex w-full min-w-0 items-center gap-2.5 text-left {hasMenu
				? 'pr-12'
				: ''} {LIST_ROW_CLASS}"
			data-rel={row.key}
			data-testid="files-root"
			onclick={onopen}
			{tabindex}
			type="button"
		>
			<span class="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted"
				><FolderIcon size={16} weight="fill" /></span
			>

			<span class="min-w-0 flex-1">
				<span
					class="block truncate text-body-sm [unicode-bidi:isolate]"
					dir="auto"
					title={name}
					>{displayName(name)}{#if row.isCwd}<span
							class="ml-1.5 rounded bg-muted px-1.5 py-0.5 align-middle text-caption text-muted-foreground"
							data-testid="files-root-working">Working folder</span
						>{/if}</span
				>

				<span
					class="block truncate text-caption text-muted-foreground"
					data-testid="files-root-line"
					title={row.own ? '' : row.path}>{second}</span
				>
			</span>

			<CaretRightIcon aria-hidden="true" class={ROW_AFFORDANCE_CLASS} size={14} />
		</button>
	{:else}
		<div
			class="flex w-full min-w-0 items-center gap-2.5 text-left {hasMenu
				? 'pr-12'
				: ''} {LIST_ROW_CLASS}"
			data-testid="files-root-missing"
		>
			<span class="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted"
				><WarningIcon size={16} /></span
			>

			<span class="min-w-0 flex-1">
				<span
					class="block truncate text-body-sm [unicode-bidi:isolate]"
					dir="auto"
					title={row.label}>{displayName(row.label)}</span
				>

				<span
					class="block truncate text-caption text-muted-foreground"
					data-testid="files-root-line">{second}</span
				>
			</span>
		</div>
	{/if}

	{#if hasMenu}
		<DropdownMenu.Root>
			<DropdownMenu.Trigger
				aria-label="Actions for {name}"
				class="absolute top-1/2 right-1 flex size-11 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground lg:size-8"
				data-testid="files-root-menu"
				tabindex={open ? tabindex : 0}
			>
				<DotsThreeIcon size={18} weight="bold" />
			</DropdownMenu.Trigger>

			<DropdownMenu.Content align="end" class="min-w-52">
				{#if canWork}
					<DropdownMenu.Item
						data-testid="files-root-work"
						onclick={() => void actions.makeWorking(row)}
						><FolderSimpleIcon size={14} />Make this the working folder</DropdownMenu.Item
					>
				{/if}

				{#if canRemove}
					<DropdownMenu.Item
						class="text-destructive"
						data-testid="files-root-remove"
						onclick={() => void actions.askRemove(row)}
						>{actions.project ? 'Take off the project' : 'Take off this chat'}</DropdownMenu.Item
					>
				{/if}
			</DropdownMenu.Content>
		</DropdownMenu.Root>
	{/if}
</div>
