<script lang="ts">
	/**
	 * The wait for the FIRST WORD of an answer (C-316), from the person pressing send, for chat sends only; and, smaller, how long the model
	 * spent reading the new text of every request (llama-server's timing line), which shows the cost of a long chat. Same range the chart shows.
	 * Typical is the median and slowest 10% the 90th percentile (never the average); a wait far beyond what its size allows (paused or asleep) is
	 * left out of both but still shown as the slowest, flagged. Plain rows under small headings (no boxes); the split by how many new tokens the model had to read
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

<div class="flex flex-col gap-6" data-testid="model-waits">
	{#if !answered}
		<div class="text-caption text-muted-foreground">Loading the waits…</div>
	{:else if !waits || (waits.count === 0 && !first)}
		<div class="text-body-sm text-muted-foreground" data-testid="model-waits-empty">No requests recorded yet</div>
	{:else}
		{#if first}
			<section class="flex flex-col gap-1">
				<h2 class="text-label font-medium text-muted-foreground">Before an answer starts</h2>

				<div class="flex flex-col divide-y divide-border/40 border-y border-border/40" data-testid="model-waits-cards">
					{#each cards as card (card.id)}
						<div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-3" data-testid="model-waits-card" data-card={card.id}>
							<span class="text-body-sm text-muted-foreground">{card.label}</span>

							<span class="text-title tabular-nums">{card.value}</span>

							<span class="w-full text-caption text-muted-foreground tabular-nums">{card.note}</span>
						</div>
					{/each}
				</div>

				<p class="text-caption text-muted-foreground" data-testid="model-waits-scope">Counted from pressing send to the first word you can read (chat sends only).{thinking}</p>
			</section>
		{:else}
			<div class="text-body-sm text-muted-foreground" data-testid="model-waits-empty-first">No chat sends recorded yet</div>
		{/if}

		{#if waits.count > 0 && readingRows.length}
			<section class="flex flex-col gap-1" data-testid="model-waits-reading">
				<h2 class="text-label font-medium text-muted-foreground">Reading the new text, every request ({waits.count.toLocaleString()})</h2>

				<div class="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 border-y border-border/40 py-3 text-body-sm tabular-nums">
					{#each readingRows as row (row.label)}
						<span class="text-muted-foreground">{row.label}</span><span>{row.value}</span>
					{/each}
				</div>

				<p class="text-caption text-muted-foreground tabular-nums" data-testid="model-waits-slowest-read">{slowRead}</p>

				<Button aria-expanded={splitOpen} class="min-h-11 w-fit px-0 text-muted-foreground hover:bg-transparent hover:text-foreground lg:min-h-9" data-testid="model-waits-split-toggle" onclick={() => (splitOpen = !splitOpen)} size="sm" variant="ghost">
					{splitOpen ? 'Hide the split by prompt size' : 'See the reading time by prompt size'}
				</Button>
			</section>

			{#if splitOpen}
				<section class="flex flex-col gap-1" data-testid="model-waits-split">
					<h2 class="text-label font-medium text-muted-foreground">New tokens the model had to read before answering</h2>

					<div class="flex flex-col divide-y divide-border/40 border-y border-border/40">
					{#each waits.sizes as size (size.id)}
						<div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3" data-testid="model-waits-size" data-size={size.id}>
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
				</section>
			{/if}
		{/if}
	{/if}
</div>
