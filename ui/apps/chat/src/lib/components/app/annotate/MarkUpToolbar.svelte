<script lang="ts">
	/**
	 * The tools: Select, then the six marks (Note, Box, Arrow, Highlight, Pen, Text), each a picture AND words in a 44px target, then Undo, Redo and Clear.
	 * A toolbar with roving focus: arrow keys move between buttons. It scrolls sideways on a phone and never wraps over the picture.
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { type MarkKind } from '#lib/utils/annotate/model.ts';
	import ArrowClockwiseIcon from 'phosphor-svelte/lib/ArrowClockwiseIcon';
	import ArrowCounterClockwiseIcon from 'phosphor-svelte/lib/ArrowCounterClockwiseIcon';
	import ArrowUpRightIcon from 'phosphor-svelte/lib/ArrowUpRightIcon';
	import CursorIcon from 'phosphor-svelte/lib/CursorIcon';
	import HighlighterCircleIcon from 'phosphor-svelte/lib/HighlighterCircleIcon';
	import NotePencilIcon from 'phosphor-svelte/lib/NotePencilIcon';
	import PencilSimpleIcon from 'phosphor-svelte/lib/PencilSimpleIcon';
	import RectangleIcon from 'phosphor-svelte/lib/RectangleIcon';
	import TextTIcon from 'phosphor-svelte/lib/TextTIcon';
	import TrashIcon from 'phosphor-svelte/lib/TrashIcon';

	interface Props {
		tool: MarkKind | null;
		canUndo: boolean;
		canRedo: boolean;
		hasMarks: boolean;
		ontool: (tool: MarkKind | null) => void;
		onundo: () => void;
		onredo: () => void;
		onclear: () => void;
	}

	let { canRedo, canUndo, hasMarks, onclear, onredo, ontool, onundo, tool }: Props = $props();

	const TOOLS = [
		{ icon: NotePencilIcon, key: 'n', kind: 'note', label: 'Note' },
		{ icon: RectangleIcon, key: 'b', kind: 'box', label: 'Box' },
		{ icon: ArrowUpRightIcon, key: 'a', kind: 'arrow', label: 'Arrow' },
		{ icon: HighlighterCircleIcon, key: 'h', kind: 'highlight', label: 'Highlight' },
		{ icon: PencilSimpleIcon, key: 'd', kind: 'pen', label: 'Pen' },
		{ icon: TextTIcon, key: 't', kind: 'text', label: 'Text' }
	] as const;

	let bar = $state<HTMLDivElement>();

	function arrows(e: KeyboardEvent) {
		if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;

		const buttons = [...(bar?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
		const at = buttons.indexOf(document.activeElement as HTMLButtonElement);

		if (at < 0) return;

		e.preventDefault();
		buttons[(at + (e.key === 'ArrowRight' ? 1 : buttons.length - 1)) % buttons.length]?.focus();
	}
</script>

<div
	bind:this={bar}
	aria-label="Mark up tools"
	class="flex items-center gap-1 overflow-x-auto border-b border-border bg-background px-2 py-1"
	data-testid="markup-toolbar"
	onkeydown={arrows}
	role="toolbar"
	tabindex="-1"
>
	<Button
		aria-label="Select and move marks (Esc)"
		aria-pressed={tool === null}
		class="min-h-11 min-w-11 shrink-0 gap-1.5"
		data-testid="markup-tool-select"
		onclick={() => ontool(null)}
		size="sm"
		title="Select and move marks (Esc)"
		variant={tool === null ? 'secondary' : 'ghost'}
	>
		<CursorIcon size={18} />Select
	</Button>

	<span aria-hidden="true" class="mx-1 h-6 w-px shrink-0 bg-border"></span>

	{#each TOOLS as t (t.kind)}
		<Button
			aria-label="{t.label} ({t.key.toUpperCase()})"
			aria-pressed={tool === t.kind}
			class="min-h-11 min-w-11 shrink-0 gap-1.5"
			data-testid="markup-tool-{t.kind}"
			onclick={() => ontool(t.kind)}
			size="sm"
			title="{t.label} ({t.key.toUpperCase()})"
			variant={tool === t.kind ? 'secondary' : 'ghost'}
		>
			<t.icon size={18} />{t.label}
		</Button>
	{/each}

	<span aria-hidden="true" class="mx-1 h-6 w-px shrink-0 bg-border"></span>

	<Button
		aria-label="Undo (Cmd+Z)"
		class="min-h-11 min-w-11 shrink-0 gap-1.5"
		data-testid="markup-undo"
		disabled={!canUndo}
		onclick={onundo}
		size="sm"
		title="Undo (Cmd+Z)"
		variant="ghost"
	>
		<ArrowCounterClockwiseIcon size={18} />Undo
	</Button>

	<Button
		aria-label="Redo (Cmd+Shift+Z)"
		class="min-h-11 min-w-11 shrink-0 gap-1.5"
		data-testid="markup-redo"
		disabled={!canRedo}
		onclick={onredo}
		size="sm"
		title="Redo (Cmd+Shift+Z)"
		variant="ghost"
	>
		<ArrowClockwiseIcon size={18} />Redo
	</Button>

	<Button
		aria-label="Clear all marks. Undo brings them back."
		class="min-h-11 min-w-11 shrink-0 gap-1.5"
		data-testid="markup-clear"
		disabled={!hasMarks}
		onclick={onclear}
		size="sm"
		title="Clear all marks. Undo brings them back."
		variant="destructive"
	>
		<TrashIcon size={18} />Clear
	</Button>
</div>
