<script lang="ts">
	/**
	 * The Pins row of the Context tab, folded open in place (C-205; owner, 2026-12-09: "see the pins already there and edit directly from the chat ... make
	 * it an expandable item"). This one row expands; every other row still opens its own screen. Folded: "Pins, N of 30". Open: the chat's active pins (the
	 * words clamped to two lines, where they came from in words and a shape), Edit and Remove on each, and a link to the Memory page for the long view.
	 * Writes go through the same service methods as the Memory page (utils/context-pins.ts), so the model hears of them through the one pin-delta path.
	 */
	import ContextLine from './ContextLine.svelte';
	import ContextRow from './ContextRow.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { Textarea } from '@ggml-org/llama-ui/ui/textarea';
	import PinAutoIcon from '#lib/components/app/memory/PinAutoIcon.svelte';
	import PinHandIcon from '#lib/components/app/memory/PinHandIcon.svelte';
	import { MEMORY_LIMITS } from '#lib/constants/memory-limits.constants.ts';
	import type { BreakdownRow } from '#lib/utils/context-breakdown.ts';
	import { type ContextPinsState, createContextPins, pinLabel } from '#lib/utils/context-pins.ts';
	import { pinCountLine } from '#lib/utils/memory-pins.ts';

	interface Props {
		controller: ReturnType<typeof createContextPins>;
		/** the prompt's own Pins row (it has the tokens), or none when nothing is counted yet */
		row: BreakdownRow | null;
		state: ContextPinsState;
		/** the Memory page, for the long view and the older pins */
		onopenall: () => void;
	}

	let { controller, onopenall, row, state: view }: Props = $props();

	let open = $state(false);
	const regionId = 'context-pins-region';
	const line = $derived(pinCountLine(view.counts.active, view.counts.max));
	const limit = MEMORY_LIMITS.PINNED_MAX_FACT_CHARS;

	function toggle(): void {
		open = !open;

		if (!open) controller.cancel();
	}

	// Esc cancels the edit that is open (and only that: the panel stays)
	function onkeydown(event: KeyboardEvent): void {
		if (event.key === 'Escape' && view.editing) {
			event.stopPropagation();
			controller.cancel();
		}
	}
</script>

<section class="flex flex-col" data-testid="context-pins-section">
	{#if row}
		<ContextRow controls={regionId} detail={line} expanded={open} onopen={toggle} {row} />
	{:else}
		<ContextLine controls={regionId} expanded={open} label="Pins" {line} onopen={toggle} testid="context-pins" />
	{/if}

	{#if open}
		<div aria-label="Pins in this chat" class="flex flex-col gap-2 px-1 pt-1 pb-2" data-testid="context-pins-list" id={regionId} role="group">
			{#if view.undo}
				<div class="flex min-h-11 items-center justify-between gap-2 rounded-md bg-muted px-2 py-1 text-body-sm lg:min-h-8" data-testid="context-pins-undo-bar" role="status">
					<span>Removed from pins.</span>

					<Button class="min-h-11 lg:min-h-8" data-testid="context-pins-undo" onclick={() => void controller.undo()} size="sm" variant="outline">Undo</Button>
				</div>
			{/if}

			{#if view.pins.length === 0}
				<p class="py-1 text-body-sm text-muted-foreground" data-testid="context-pins-empty">No pins yet. Select words in a message and press Pin.</p>
			{:else}
				<ul class="flex max-h-80 min-w-0 flex-col gap-1 overflow-x-hidden overflow-y-auto" data-testid="context-pins-scroll">
					{#each view.pins as pin (pin.id)}
						{@const label = pinLabel(pin)}

						<li class="flex min-w-0 flex-col gap-1 rounded-md border border-border px-2 py-2" data-kind={pin.kind} data-pin={pin.id} data-testid="context-pin">
							{#if view.editing?.id === pin.id}
								<Textarea
									aria-label="The words of this pin"
									class="min-h-24 text-body-sm"
									data-testid="context-pin-input"
									oninput={(event) => controller.setDraft(event.currentTarget.value)}
									{onkeydown}
									value={view.editing.draft}
								/>

								<span class="text-caption {view.editing.draft.length > limit ? 'text-destructive' : 'text-muted-foreground'}" data-testid="context-pin-count">{view.editing.draft.length.toLocaleString()} of {limit.toLocaleString()} characters</span>

								{#if view.message}
									<p class="text-body-sm text-destructive" data-testid="context-pins-message" role="alert">{view.message}</p>
								{/if}

								<div class="flex flex-wrap gap-2">
									<Button class="min-h-11 lg:min-h-8" data-testid="context-pin-save" onclick={() => void controller.save()} size="sm">Save</Button>

									<Button class="min-h-11 lg:min-h-8" data-testid="context-pin-cancel" onclick={() => controller.cancel()} size="sm" variant="ghost">Cancel</Button>
								</div>
							{:else}
								<span class="flex min-w-0 items-start gap-2">
									<span aria-hidden="true" class="mt-0.5 shrink-0 text-muted-foreground" data-shape={label.shape}>
										{#if label.shape === 'hand'}<PinHandIcon size={14} />{:else}<PinAutoIcon size={14} />{/if}
									</span>

									<span class="line-clamp-2 min-w-0 text-body-sm break-words" data-testid="context-pin-text" title={pin.text}>{pin.text}</span>
								</span>

								<span class="text-caption text-muted-foreground" data-testid="context-pin-label">{label.words}{pin.edited ? ' · edited' : ''}</span>

								<div class="flex flex-wrap gap-2">
									<Button class="min-h-11 lg:min-h-8" data-testid="context-pin-edit" onclick={() => controller.startEdit(pin.id)} size="sm" variant="outline">Edit</Button>

									<Button class="min-h-11 lg:min-h-8" data-testid="context-pin-remove" onclick={() => void controller.remove(pin.id)} size="sm" variant="outline">Remove</Button>
								</div>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}

			{#if view.message && !view.editing}
				<p class="text-body-sm text-destructive" data-testid="context-pins-message" role="alert">{view.message}</p>
			{/if}

			<div class="flex flex-wrap items-center justify-between gap-2">
				<span class="text-caption text-muted-foreground" data-testid="context-pins-count">{line}</span>

				<Button class="min-h-11 lg:min-h-8" data-testid="context-pins-open-all" onclick={onopenall} size="sm" variant="ghost">Open all pins</Button>
			</div>
		</div>
	{/if}
</section>
