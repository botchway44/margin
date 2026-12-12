<script lang="ts">
	/**
	 * The wait for the FIRST WORD of an answer (C-316), from the person pressing send, for chat sends only; and, smaller, how long the model
	 * spent reading the new text of every request (llama-server's timing line), which shows the cost of a long chat. Same range the chart shows.
	 * Typical is the median and slowest 10% the 90th percentile (never the average); a wait far beyond what its size allows (paused or asleep) is
	 * left out of both but still shown as the slowest, flagged. Three small cards first; the split by how many new tokens the model had to read
	 * opens only when picked.
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { STORE_URL } from '#lib/services/remote-db.ts';
	import { parseWaits, waitNumbers, waitWords, type Waits } from '#lib/utils/model-waits.ts';
	import { onDestroy, onMount, untrack } from 'svelte';

	/** `ask` gives the store's query for the range on screen, worked out afresh each time (a range that reaches today ends at the moment of asking) */
	let { ask, clock, waits = $bindable(null) }: { ask: () => string; clock: (t: number) => string; waits?: Waits | null } = $props();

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

	const first = $derived(waits?.firstWord ?? null);
	// the words come from ONE function (waitNumbers), so what the cards say is what anything that explains them reads too
	const numbers = $derived(waits ? waitNumbers(waits, clock) : []);
	const cards = $derived(first ? numbers.slice(0, 3).map((n, i) => ({ ...n, id: ['first-word', 'first-word-fastest', 'first-word-slowest'][i] })) : []);
	/** the smaller card: label and value rows, like the cards above it */
	const readingRows = $derived(
		waits?.wait && waits.reading
			? [
					{ label: 'Typical', value: waitWords(waits.wait.typical) },
					{ label: 'Slowest 10%', value: waitWords(waits.wait.slowest10) },
					{ label: 'Reading speed', value: `${Math.round(waits.reading.typical).toLocaleString()} tok/s typical, ${Math.round(waits.reading.fastest).toLocaleString()} fastest` }
				]
			: []
	);
	const slowRead = $derived(waits?.wait ? `Slowest ${waitWords(waits.wait.slowest.ms)} at ${clock(waits.wait.slowest.t)}${waits.wait.slowest.paused ? ' · paused or asleep' : ''}` : '');
	const thinking = $derived(
		first?.thinking ? ` Hidden thinking time is included (thinking started after about ${waitWords(first.thinking.typical)}${first.thinking.count > 1 ? `, in ${first.thinking.count.toLocaleString()} of ${first.count.toLocaleString()} sends` : ''}).` : ''
	);
</script>

<div class="flex flex-col gap-2" data-testid="model-waits">
	{#if !answered}
		<div class="text-caption text-muted-foreground">Loading the waits…</div>
	{:else if !waits || (waits.count === 0 && !first)}
		<div class="rounded-xl bg-muted p-3 text-body-sm text-muted-foreground" data-testid="model-waits-empty">No requests recorded yet</div>
	{:else}
		{#if first}
			<div class="grid grid-cols-1 gap-2 sm:grid-cols-3" data-testid="model-waits-cards">
				{#each cards as card (card.id)}
					<div class="rounded-xl bg-muted p-3" data-testid="model-waits-card" data-card={card.id}>
						<div class="text-caption text-muted-foreground">{card.label}</div>

						<div class="text-title tabular-nums">{card.value}</div>

						<div class="text-caption text-muted-foreground tabular-nums">{card.note}</div>
					</div>
				{/each}
			</div>

			<div class="text-caption text-muted-foreground" data-testid="model-waits-scope">Counted from pressing send to the first word you can read (chat sends only).{thinking}</div>
		{:else}
			<div class="rounded-xl bg-muted p-3 text-body-sm text-muted-foreground" data-testid="model-waits-empty-first">No chat sends recorded yet</div>
		{/if}

		{#if waits.count > 0 && readingRows.length}
			<div class="rounded-xl bg-muted/60 p-3" data-testid="model-waits-reading">
				<div class="text-caption text-muted-foreground">Reading the new text, every request ({waits.count.toLocaleString()})</div>

				<div class="grid grid-cols-[auto_1fr] gap-x-4 text-body-sm tabular-nums">
					{#each readingRows as row (row.label)}
						<span class="text-muted-foreground">{row.label}</span><span>{row.value}</span>
					{/each}
				</div>

				<div class="mt-1 text-caption text-muted-foreground tabular-nums" data-testid="model-waits-slowest-read">{slowRead}</div>
			</div>

			<Button aria-expanded={splitOpen} class="min-h-11 w-fit lg:min-h-9" data-testid="model-waits-split-toggle" onclick={() => (splitOpen = !splitOpen)} size="sm" variant="secondary">
				{splitOpen ? 'Hide the split by prompt size' : 'See the reading time by prompt size'}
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
	{/if}
</div>
