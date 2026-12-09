<script lang="ts">
	/**
	 * The chat model's activity: how fast it writes (tokens per second), how fast it reads the chat before an answer,
	 * and how full its context is. The store records it all the time (last 24 hours), so the time-range buttons
	 * go back past this page's life. `big` is the expanded view.
	 */
	import LiveLine from './LiveLine.svelte';
	import StatusDot from '#lib/components/app/misc/StatusDot.svelte';
	import { STORE_URL } from '#lib/services/remote-db.ts';
	import { getModelHealth } from '#lib/services/systems.service.ts';
	import { FAILING_WORDS, type ModelHealth, modelDot } from '#lib/utils/model-health.ts';
	import { onDestroy, onMount, untrack } from 'svelte';

	interface Props {
		big?: boolean;
	}

	interface Point {
		t: number;
		wrote: number;
		read: number;
		context: number;
	}

	interface Gap {
		from: number;
		to: number;
	}

	let { big = false }: Props = $props();

	const WINDOWS = [
		{ label: '1m', secs: 60 },
		{ label: '10m', secs: 600 },
		{ label: '1h', secs: 3600 },
		{ label: '24h', secs: 86400 }
	];

	let span = $state(untrack(() => (big ? 600 : 60)));
	let points = $state<Point[]>([]);
	let gaps = $state<Gap[]>([]);
	let reachable = $state(true);
	/** the store's real answer: a model can be reachable and still fail every request */
	let health = $state<ModelHealth | null>(null);
	let timer: ReturnType<typeof setInterval> | undefined;

	async function load() {
		try {
			const response = await fetch(`${STORE_URL}/api/model/activity?window=${span}&points=${untrack(() => (big ? 400 : 200))}`);
			const data: { gaps?: Gap[]; points?: Point[]; reachable?: boolean } = await response.json();

			points = data.points ?? [];
			gaps = data.gaps ?? [];
			reachable = data.reachable !== false;
			health = (await getModelHealth())?.state ?? null;
		} catch {
			reachable = false;
		}
	}

	onMount(() => {
		void load();
		timer = setInterval(() => void load(), 2000);
	});
	onDestroy(() => clearInterval(timer));

	const clock = (t: number) => new Date(t * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
	// Time nothing was recording (the store or the model was off): said in words, because the chart can only join dots.
	const gapNote = $derived(
		gaps.length
			? `Not recording: ${gaps
					.slice(-3)
					.map((g) => `${clock(g.from)} to ${clock(g.to)}`)
					.join(', ')}${gaps.length > 3 ? ` (and ${gaps.length - 3} earlier)` : ''}`
			: ''
	);
	const failing = $derived(reachable && health === 'failing');
	const latest = $derived(points.at(-1));
	const wrote = $derived(points.map((p) => ({ time: p.t, value: p.wrote })));
	const read = $derived(points.map((p) => ({ time: p.t, value: p.read })));
	const busy = $derived((latest?.wrote ?? 0) > 0 || (latest?.read ?? 0) > 0);
	const peak = $derived(Math.max(0, ...points.map((p) => p.wrote)));
	const active = $derived(points.filter((p) => p.wrote > 0));
	const average = $derived(active.length ? active.reduce((sum, p) => sum + p.wrote, 0) / active.length : 0);
</script>

<div class="flex flex-col gap-2" data-testid="model-activity">
	<div class="flex flex-wrap items-center justify-between gap-2 text-muted-foreground {big ? 'text-body' : 'text-caption'}">
		<span class="flex items-center gap-1.5">
			{#if failing}
				<StatusDot state={modelDot('failing')} />{FAILING_WORDS}
			{:else}
				<span class="relative flex {big ? 'size-2.5' : 'size-2'}">
					{#if busy}<span class="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-60"></span>{/if}

					<span class="relative inline-flex size-2 rounded-full {reachable ? (busy ? 'bg-primary' : 'bg-muted-foreground/50') : 'bg-destructive'}"></span>
				</span>
				{reachable ? (busy ? 'The model is working' : 'The model is idle') : 'The model is offline'}
			{/if}
		</span>

		<span class="tabular-nums">
			{latest?.wrote ?? 0} tok/s written · {latest?.read ?? 0} read · context {Math.round((latest?.context ?? 0) * 100)}%
		</span>
	</div>

	<div class={big ? 'mb-6 h-72' : 'mb-4 h-28'}>
		<LiveLine
			data={wrote}
			emptyText="No activity in this range"
			formatValue={(v) => `${v.toFixed(1)} tok/s`}
			onWindowChange={(secs) => { span = secs; void load(); }}
			series={[
				{ color: '#3b6fd8', data: wrote, id: 'Writing', value: latest?.wrote ?? 0 },
				{ color: '#9ca3af', data: read, id: 'Reading the chat', value: latest?.read ?? 0 }
			]}
			value={latest?.wrote ?? 0}
			window={span}
			windows={WINDOWS}
		/>
	</div>

	{#if gapNote}
		<div class="text-caption text-muted-foreground" data-testid="model-activity-gaps">{gapNote}</div>
	{/if}

	{#if big}
		<div class="grid grid-cols-3 gap-2" data-testid="model-activity-stats">
			{#each [{ label: 'Fastest writing', value: `${peak.toFixed(1)} tok/s` }, { label: 'Average while writing', value: `${average.toFixed(1)} tok/s` }, { label: 'Time working', value: `${Math.round((active.length / Math.max(1, points.length)) * 100)}%` }] as stat (stat.label)}
				<div class="rounded-xl bg-muted p-3">
					<div class="text-caption text-muted-foreground">{stat.label}</div>

					<div class="text-title tabular-nums">{stat.value}</div>
				</div>
			{/each}
		</div>
	{/if}
</div>
