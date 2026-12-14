<script lang="ts">
	/**
	 * The tools of a PDF page (docs/plans/select-and-ask.md 3.3, 5): Select (the default: a normal text selection, then the pill), Area and Draw, each an icon AND a
	 * word, and Ask about this page. While a drawing has strokes, Add drawing and Clear show. A roving toolbar: arrows move between the tools, each is
	 * `aria-pressed`. The side panel is not mounted on a phone, so the touch rule is for a tablet's 768.
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import ChatCircleTextIcon from 'phosphor-svelte/lib/ChatCircleTextIcon';
	import CursorTextIcon from 'phosphor-svelte/lib/CursorTextIcon';
	import PencilSimpleIcon from 'phosphor-svelte/lib/PencilSimpleIcon';
	import SelectionIcon from 'phosphor-svelte/lib/SelectionIcon';

	export type PdfTool = 'area' | 'draw' | 'select';

	interface Props {
		tool: PdfTool;
		/** pen strokes waiting to be added as a drawing */
		strokes: number;
		/** the page is ready to be pictured */
		ready: boolean;
		ontool: (tool: PdfTool) => void;
		onpage: () => void;
		onadd: () => void;
		onclear: () => void;
	}

	let { onadd, onclear, onpage, ontool, ready, strokes, tool }: Props = $props();

	const TOOLS: { id: PdfTool; label: string; hint: string; Icon: typeof SelectionIcon }[] = [
		{ Icon: CursorTextIcon, hint: 'Select words, then Ask about this', id: 'select', label: 'Select' },
		{ Icon: SelectionIcon, hint: 'Drag a box on the page', id: 'area', label: 'Area' },
		{ Icon: PencilSimpleIcon, hint: 'Draw on the page with a pen', id: 'draw', label: 'Draw' }
	];
	let bar = $state<HTMLElement>();

	function onkeydown(e: KeyboardEvent) {
		if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;

		const buttons = [...(bar?.querySelectorAll<HTMLButtonElement>('[data-tool]') ?? [])];
		const at = buttons.findIndex((b) => b === document.activeElement);

		if (at === -1) return;

		e.preventDefault();
		buttons[(at + (e.key === 'ArrowRight' ? 1 : buttons.length - 1)) % buttons.length].focus();
	}
</script>

<div
	bind:this={bar}
	aria-label="PDF tools"
	class="flex flex-wrap items-center gap-1 border-b border-border bg-background px-2 py-1"
	data-testid="ask-pdf-tools"
	{onkeydown}
	role="toolbar"
	tabindex="-1"
>
	{#each TOOLS as { Icon, hint, id, label } (id)}
		<Button
			aria-label="{label}. {hint}"
			aria-pressed={tool === id}
			class="min-h-8 max-[768px]:min-h-11 gap-1.5 px-2 text-body-sm {tool === id ? 'bg-accent text-accent-foreground' : ''}"
			data-testid="ask-pdf-tool-{id}"
			data-tool={id}
			onclick={() => ontool(id)}
			size="sm"
			tabindex={tool === id ? 0 : -1}
			title={hint}
			variant="ghost"
		>
			<Icon aria-hidden="true" size={16} />

			{label}
		</Button>
	{/each}

	{#if strokes > 0}
		<Button class="min-h-8 max-[768px]:min-h-11 px-2 text-body-sm" data-testid="ask-pdf-add-drawing" onclick={onadd} size="sm" variant="default">Add drawing</Button>

		<Button class="min-h-8 max-[768px]:min-h-11 px-2 text-body-sm" data-testid="ask-pdf-clear-drawing" onclick={onclear} size="sm" variant="ghost">Clear</Button>
	{/if}

	<span class="flex-1"></span>

	<Button class="min-h-8 max-[768px]:min-h-11 gap-1.5 px-2 text-body-sm" data-testid="ask-pdf-page" disabled={!ready} onclick={onpage} size="sm" variant="ghost">
		<ChatCircleTextIcon aria-hidden="true" size={16} />

		Ask about this page
	</Button>
</div>
