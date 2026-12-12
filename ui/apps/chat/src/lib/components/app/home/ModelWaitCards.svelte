<script lang="ts">
	/**
	 * The wait before the answer starts and how fast the model reads (C-316), for the same range the chart shows. Three small cards first
	 * (the same look as the writing cards beside them); the split by how many new tokens the model had to read opens only when picked.
	 * Typical is the median and slowest 10% the 90th percentile (never the average); a wait far beyond what its size allows (paused or asleep) is left out of both but still shown as the slowest, flagged.
	 * The numbers come from llama-server's own timing line, one per request, so they count every request the model got (chat and background jobs alike).
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { STORE_URL } from '#lib/services/remote-db.ts';
	import { parseWaits, waitWords, type Waits } from '#lib/utils/model-waits.ts';
	import { onDestroy, onMount, untrack } from 'svelte';

	/** `ask` gives the store's query for the range on screen, worked out afresh each time (a range that reaches today ends at the moment of asking) */
	let { ask, clock }: { ask: () => string; clock: (t: number) => string } = $props();

	let waits = $state<Waits | null>(null);
	let answered = $state(false);
	let splitOpen = $state(false);
	let request = 0;
	let timer: ReturnType<typeof setInterval> | undefined;

	async function load(asked: string) {
		const mine = ++request;

		try {
			const response = await fetch(`${STORE_URL}/api/model/waits?${asked}`);
			const next = response.ok ? parseWaits(await response.json()) : null;

			if (mine !== request) return;

			waits = next;
			answered = true;
		} catch {
			if (mine === request) answered = true;
		}
	}

	// a new range: ask again at once (the last answer is dropped, so one range's numbers are never shown under another's name)
	$effect(() => {
		const asked = ask();

		waits = null;
		answered = false;
		void load(asked);
	});

	onMount(() => {
		timer = setInterval(() => void load(untrack(ask)), 10000);
	});
	onDestroy(() => clearInterval(timer));

	const cards = $derived(
		waits?.wait && waits.reading
			? [
					{ id: 'reading', label: 'Fastest reading', note: `Typical ${Math.round(waits.reading.typical).toLocaleString()} tok/s`, value: `${Math.round(waits.reading.fastest).toLocaleString()} tok/s` },
					{ id: 'typical', label: 'Typical wait', note: `Slowest 10%: ${waitWords(waits.wait.slowest10)}`, value: waitWords(waits.wait.typical) },
					{ id: 'slowest', label: 'Slowest wait', note: `${clock(waits.wait.slowest.t)} · ${waits.wait.slowest.tokens.toLocaleString()} tokens${waits.wait.slowest.paused ? ' · paused or asleep' : ''}`, value: waitWords(waits.wait.slowest.ms) }
				]
			: []
	);
</script>

<div class="flex flex-col gap-2" data-testid="model-waits">
	{#if !answered}
		<div class="text-caption text-muted-foreground">Loading the waits…</div>
	{:else if !waits || waits.count === 0 || cards.length === 0}
		<div class="rounded-xl bg-muted p-3 text-body-sm text-muted-foreground" data-testid="model-waits-empty">No requests recorded yet</div>
	{:else}
		<div class="grid grid-cols-1 gap-2 sm:grid-cols-3" data-testid="model-waits-cards">
			{#each cards as card (card.id)}
				<div class="rounded-xl bg-muted p-3" data-testid="model-waits-card" data-card={card.id}>
					<div class="text-caption text-muted-foreground">{card.label}</div>

					<div class="text-title tabular-nums">{card.value}</div>

					<div class="text-caption text-muted-foreground tabular-nums">{card.note}</div>
				</div>
			{/each}
		</div>

		<Button aria-expanded={splitOpen} class="min-h-11 w-fit lg:min-h-9" data-testid="model-waits-split-toggle" onclick={() => (splitOpen = !splitOpen)} size="sm" variant="secondary">
			{splitOpen ? 'Hide the split by prompt size' : 'See the wait by prompt size'}
		</Button>

		{#if splitOpen}
			<div class="flex flex-col divide-y divide-border/40 rounded-xl bg-muted" data-testid="model-waits-split">
				<div class="px-3 py-2 text-caption text-muted-foreground">New tokens the model had to read before answering</div>

				{#each waits.sizes as size (size.id)}
					<div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-3 py-2" data-testid="model-waits-size" data-size={size.id}>
						<span class="text-body-sm">{size.label} <span class="text-caption text-muted-foreground">({size.count.toLocaleString()} {size.count === 1 ? 'request' : 'requests'})</span></span>

						<span class="text-caption text-muted-foreground tabular-nums">
							{#if size.wait}
								typical {waitWords(size.wait.typical)} · slowest 10% {waitWords(size.wait.slowest10)} · slowest {waitWords(size.wait.slowest.ms)}{size.wait.slowest.paused ? ' (paused or asleep)' : ''}
							{:else}
								none
							{/if}
						</span>
					</div>
				{/each}
			</div>
		{/if}
	{/if}
</div>
