<script lang="ts">
	import {
		ChatFormPickerList,
		ChatFormPickerListItem,
		ChatFormPickerPopover
	} from '#lib/components/app/chat/index.ts';
	import { KeyboardKey } from '#lib/enums/index.ts';
	import { usePickerNavigation } from '#lib/hooks/use-picker-navigation.svelte.ts';
	import type { ChatFormCommand } from '#lib/types/index.ts';
	import { matchCommands } from '#lib/utils/chat-commands.ts';

	/**
	 * Slash-command picker; `query` (typed after `/`) filters the commands.
	 * The parent owns the "dismissed token, don't act until it changes"
	 * snapshot, so this picker just renders and reports selection.
	 */
	interface Props {
		class?: string;
		customAnchor?: HTMLElement | null;
		isOpen: boolean;
		query: string;
		commands: ChatFormCommand[];
		onClose: () => void;
		onSelect: (command: ChatFormCommand) => void;
	}

	let {
		class: className = '',
		commands,
		customAnchor = null,
		isOpen,
		onClose,
		onSelect,
		query
	}: Props = $props();

	const filteredCommands = $derived(matchCommands(commands, query ?? ''));
	// the greyed-out command typed by its whole name: Enter stays in the box instead of sending it as a message
	const namedDisabled = $derived(
		filteredCommands.length === 1 &&
			filteredCommands[0].disabled &&
			filteredCommands[0].name === (query ?? '').trim().toLowerCase()
	);

	function firstEnabledIndex(): number {
		return filteredCommands.findIndex((c) => !c.disabled);
	}

	function stepEnabled(from: number, dir: number): number {
		const n = filteredCommands.length;

		if (n === 0) return -1;

		for (let i = 1; i <= n; i++) {
			const idx = (from + dir * i + n) % n;

			if (!filteredCommands[idx].disabled) return idx;
		}

		return -1;
	}

	const nav = usePickerNavigation({
		count: () => filteredCommands.length,
		isOpen: () => isOpen,
		onClose: () => onClose(),
		onSelect: (index) => handleSelect(filteredCommands[index]),
		step: (from, dir) => (from < 0 ? firstEnabledIndex() : stepEnabled(from, dir))
	});

	$effect(() => {
		if (isOpen) {
			nav.reset(firstEnabledIndex());
		}
	});

	$effect(() => {
		if (nav.hoveredIndex < 0 || nav.hoveredIndex >= filteredCommands.length) {
			nav.reset(firstEnabledIndex());

			return;
		}

		if (filteredCommands[nav.hoveredIndex].disabled) {
			nav.reset(firstEnabledIndex());
		}
	});

	function handleSelect(command: ChatFormCommand) {
		if (command.disabled) return;

		onSelect(command);
		onClose();
	}

	export function handleKeydown(event: KeyboardEvent): boolean {
		if (isOpen && namedDisabled && event.key === KeyboardKey.ENTER) {
			event.preventDefault();

			return true;
		}

		return nav.handleKeydown(event);
	}
</script>

<ChatFormPickerPopover
	bind:isOpen
	class={className}
	{customAnchor}
	{onClose}
	onKeydown={handleKeydown}
	srLabel="Open command picker"
>
	<ChatFormPickerList
		emptyMessage="No matching command"
		isLoading={false}
		itemKey={(command) => command.name}
		items={filteredCommands}
		scrollTrigger={nav.scrollTrigger}
		searchQuery={query ?? ''}
		selectedIndex={nav.hoveredIndex}
		showSearchInput={false}
	>
		{#snippet item(command, index, isSelected)}
			<ChatFormPickerListItem
				dataIndex={index}
				disabled={command.disabled}
				{isSelected}
				onclick={() => handleSelect(command)}
				onhover={() => {
					if (!command.disabled) nav.setHover(index);
				}}
			>
				<div class="flex min-w-0 flex-1 flex-col">
					<span class="font-mono text-label">/{command.name}</span>

					<span class="min-w-0 flex-1 truncate text-left text-caption text-muted-foreground">
						{command.description}
					</span>
				</div>
			</ChatFormPickerListItem>
		{/snippet}
	</ChatFormPickerList>
</ChatFormPickerPopover>
