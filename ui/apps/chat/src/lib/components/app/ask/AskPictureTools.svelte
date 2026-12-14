<script lang="ts">
	/**
	 * The tools of a picture (docs/plans/select-and-ask.md 3.3, 5): Select, Area and Draw, each an icon AND a word, as a toolbar with one stop (arrow keys move
	 * between them) and `aria-pressed`. While drawing it also holds Add drawing, Undo and Cancel; "Ask about this picture" asks about all of it. It sits
	 * ABOVE the picture, never over it, and wraps on a narrow panel.
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import ArrowUUpLeftIcon from 'phosphor-svelte/lib/ArrowUUpLeftIcon';
	import BoundingBoxIcon from 'phosphor-svelte/lib/BoundingBoxIcon';
	import ChatCircleTextIcon from 'phosphor-svelte/lib/ChatCircleTextIcon';
	import CheckIcon from 'phosphor-svelte/lib/CheckIcon';
	import CursorIcon from 'phosphor-svelte/lib/CursorIcon';
	import PencilSimpleLineIcon from 'phosphor-svelte/lib/PencilSimpleLineIcon';
	import XIcon from 'phosphor-svelte/lib/XIcon';

	export type PictureTool = 'select' | 'area' | 'draw';

	interface Props {
		tool: PictureTool;
		/** strokes drawn and not yet added */
		drawn: number;
		/** the picture is ready to be cut */
		ready: boolean;
		ontool: (tool: PictureTool) => void;
		onadd: () => void;
		onundo: () => void;
		oncancel: () => void;
		onwhole?: () => void;
		/** the words of the "ask about all of it" button (default "Ask about this picture"; a page says "Ask about this whole page") */
		wholeLabel?: string;
		/** show "Ask about all of it" (a text surface has "Ask about this file" instead) */
		whole?: boolean;
		/** over words (S6): the drawing buttons take their place whenever Area or Draw is on, and are only hidden until there is a drawing, so the toolbar never changes height (a still picture of the panel is of one size) */
		steady?: boolean;
	}

	let { drawn, onadd, oncancel, ontool, onundo, onwhole, ready, steady = false, tool, whole = true, wholeLabel = 'Ask about this picture' }: Props = $props();

	const TOOLS: { id: PictureTool; label: string; hint: string; icon: typeof CursorIcon }[] = [
		{ hint: 'Look at the picture and scroll as usual', icon: CursorIcon, id: 'select', label: 'Select' },
		{ hint: 'Drag a box around a part of the picture', icon: BoundingBoxIcon, id: 'area', label: 'Area' },
		{ hint: 'Draw on the picture with a mouse, finger or pen', icon: PencilSimpleLineIcon, id: 'draw', label: 'Draw' }
	];
	const BIG = 'min-h-8 gap-1.5 px-2 text-body-sm max-lg:min-h-11';

	// one stop in the toolbar: Left and Right move between the tools
	function keydown(event: KeyboardEvent) {
		const i = TOOLS.findIndex((t) => t.id === tool);
		const next = event.key === 'ArrowRight' ? i + 1 : event.key === 'ArrowLeft' ? i - 1 : null;

		if (next === null) return;

		event.preventDefault();
		const to = TOOLS[(next + TOOLS.length) % TOOLS.length].id;

		ontool(to);
		queueMicrotask(() => document.querySelector<HTMLElement>(`[data-testid="ask-tool-${to}"]`)?.focus());
	}
</script>

<div class="flex flex-wrap items-center gap-1 border-b border-border px-3 py-1" data-testid="ask-picture-tools">
	<div aria-label="Picture tools" class="flex items-center gap-1" onkeydown={keydown} role="toolbar" tabindex="-1">
		{#each TOOLS as t (t.id)}
			{@const Icon = t.icon}
			<Button aria-pressed={tool === t.id} class={BIG} data-testid="ask-tool-{t.id}" disabled={!ready} onclick={() => ontool(t.id)} size="sm" tabindex={tool === t.id ? 0 : -1} title={t.hint} variant={tool === t.id ? 'secondary' : 'ghost'}>
				<Icon aria-hidden="true" size={16} />{t.label}
			</Button>
		{/each}
	</div>

	{#if steady ? tool !== 'select' : tool === 'draw' && drawn > 0}
		{@const shown = tool === 'draw' && drawn > 0}
		<!-- a picture's buttons sit straight in the toolbar (`contents`); over words they are one group that keeps its place -->
		<div class:invisible={steady && !shown} class={steady ? 'flex items-center gap-1' : 'contents'} data-testid="ask-draw-actions">
			<Button class={BIG} data-testid="ask-draw-add" onclick={onadd} size="sm" variant="default">
				<CheckIcon aria-hidden="true" size={16} />Add drawing
			</Button>

			<Button aria-label="Take back the last stroke" class={BIG} data-testid="ask-draw-undo" onclick={onundo} size="sm" variant="ghost">
				<ArrowUUpLeftIcon aria-hidden="true" size={16} />Undo
			</Button>

			<Button class={BIG} data-testid="ask-draw-cancel" onclick={oncancel} size="sm" variant="ghost">
				<XIcon aria-hidden="true" size={16} />Cancel
			</Button>
		</div>
	{/if}

	<span class="flex-1"></span>

	{#if whole}
		<Button class={BIG} data-testid="ask-picture-whole" disabled={!ready} onclick={onwhole} size="sm" title="Ask about all of it" variant="ghost">
			<ChatCircleTextIcon aria-hidden="true" size={16} />{wholeLabel}
		</Button>
	{/if}
</div>
