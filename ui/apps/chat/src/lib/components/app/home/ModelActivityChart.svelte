<script lang="ts">
	/**
	 * The chat model's activity: how fast it writes (tokens per second), how fast it reads the chat before an answer,
	 * and how full its context is. The store records it all the time (30 days), so the time-range buttons go back
	 * past this page's life (up to 24 hours) and, in the big view, a calendar picks a range of up to 30 days (ActivityRangePicker). `big` is the full page's view (ModelActivityPage).
	 */
	import ActivityRangePicker from './ActivityRangePicker.svelte';
	import DayChart from './DayChart.svelte';
	import LiveLine from './LiveLine.svelte';
	import ModelWaitCards from './ModelWaitCards.svelte';
	import WaitChart from './WaitChart.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import StatusDot from '#lib/components/app/misc/StatusDot.svelte';
	import { STORE_URL } from '#lib/services/remote-db.ts';
	import { getModelHealth } from '#lib/services/systems.service.ts';
	import { chatStore, conversationsStore } from '#lib/stores/index.ts';
	import { isSameDay } from '#lib/utils/activity-days.ts';
	import { type ActivityRange, rangeEnd, rangeLabel, rangePoints, rangeQuery, rangeSpan, shortDay } from '#lib/utils/activity-range.ts';
	import { askNumbersMessage } from '#lib/utils/ask-numbers.ts';
	import { FAILING_WORDS, modelDot,type ModelHealth } from '#lib/utils/model-health.ts';
	import { type Waits } from '#lib/utils/model-waits.ts';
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
	/** big view only: the days to look at (local midnight of the first to local midnight after the last); null is live */
	let day = $state<ActivityRange | null>(null);
	/** the store's sentence when it cannot answer a day */
	let problem = $state('');
	/** false from picking a day until the store answers, so "Recorded 100%" never flashes over an empty chart */
	let answered = $state(false);
	let request = 0;
	/** the end (unix seconds) of the request whose answer is on screen: the chart and the percentage use THIS, never the clock now, so a refresh moves the right edge */
	let shownEnd = $state(0);

	async function load() {
		const mine = ++request;

		try {
			const nowSecs = Date.now() / 1000;
			const asked = day ? rangeEnd(day, nowSecs) : 0;
			const query = day ? rangeQuery(day, rangePoints(day), nowSecs) : `window=${span}&points=${untrack(() => (big ? 400 : 200))}`;
			const response = await fetch(`${STORE_URL}/api/model/activity?${query}`);
			const data: { error?: string; gaps?: Gap[]; points?: Point[]; reachable?: boolean } = await response.json();

			if (mine !== request) return; // a newer day was asked for meanwhile

			answered = true;
			shownEnd = asked;
			problem = response.ok ? '' : (data.error ?? 'The store could not show that day.');
			points = data.points ?? [];
			gaps = data.gaps ?? [];
			reachable = data.reachable !== false;

			if (!day) health = (await getModelHealth())?.state ?? null;
		} catch {
			reachable = false;
		}
	}

	function pickRange(next: ActivityRange | null) {
		day = next;
		answered = false;
		shownEnd = 0;
		points = [];
		gaps = [];
		void load();
	}

	/** big view: the cards' numbers (also the chart's dots, so both read the same answer) and whether the chart shows the wait for the first word in place of the speed lines */
	let waits = $state<Waits | null>(null);
	let showWait = $state(false);
	const waitView = $derived.by(() => {
		void waits;

		const nowSecs = Date.now() / 1000;

		return day ? { end: shownEnd || rangeSpan(day).end, start: rangeSpan(day).start } : { end: nowSecs, start: nowSecs - span };
	});

	let ticks = 0;

	onMount(() => {
		void load();
		timer = setInterval(() => {
			ticks++;

			// live every 2 s; a range whose last answer stopped before its final midnight (it reaches today) is refreshed every 30 s; finished days do not change
			if (!day || (ticks % 15 === 0 && shownEnd > 0 && shownEnd < rangeSpan(day).end)) void load();
		}, 2000);
	});
	onDestroy(() => clearInterval(timer));

	const several = $derived(day ? !isSameDay(day.from, day.to) : false);
	// over several days a time alone is ambiguous ("9:00 AM" of which day?), so it carries its date
	const clock = (t: number) => {
		const at = new Date(t * 1000);
		const time = at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

		return several ? `${shortDay(at)} ${time}` : time;
	};
	// Time nothing was recording (the store or the model was off): said in words, because the chart can only join dots.
	const gapNote = $derived(
		gaps.length
			? `Not recording: ${gaps
					.slice(-3)
					.map((g) => `${clock(g.from)} to ${clock(g.to)}`)
					.join(', ')}${gaps.length > 3 ? ` (and ${gaps.length - 3} earlier)` : ''}`
			: ''
	);
	/** the seconds the chart shows: from the first midnight to the end of the last answer (the last midnight, or the moment asked when the range reaches today) */
	const range = $derived(day ? { end: shownEnd || rangeSpan(day).end, start: rangeSpan(day).start } : null);
	const recorded = $derived(range ? Math.max(0, Math.round((1 - gaps.reduce((sum, g) => sum + g.to - g.from, 0) / (range.end - range.start)) * 100)) : 0);
	/** the same range the chart shows, for the wait cards (the store takes no point count for these); asked afresh each time so a range that reaches today ends now */
	const waitQuery = () => (day ? rangeQuery(day, rangePoints(day), Date.now() / 1000).replace(/&points=\d+/, '') : `window=${span}`);
	const failing = $derived(reachable && health === 'failing');
	const latest = $derived(points.at(-1));
	const wrote = $derived(points.map((p) => ({ time: p.t, value: p.wrote })));
	const read = $derived(points.map((p) => ({ time: p.t, value: p.read })));
	const busy = $derived((latest?.wrote ?? 0) > 0 || (latest?.read ?? 0) > 0);
	const peak = $derived(Math.max(0, ...points.map((p) => p.wrote)));
	const active = $derived(points.filter((p) => p.wrote > 0));
	const average = $derived(active.length ? active.reduce((sum, p) => sum + p.wrote, 0) / active.length : 0);

	/** the range in words, for the chat that explains the numbers */
	const rangeWords = $derived(day ? rangeLabel(day) : span >= 3600 ? `the last ${span / 3600 === 1 ? 'hour' : `${span / 3600} hours`}` : `the last ${span / 60 === 1 ? 'minute' : `${span / 60} minutes`}`);

	/** A real chat opens, the way the new-chat screen sends a first message (no chat is active, so the send creates one and goes to it); it holds only these numbers and the person keeps asking there. */
	async function askAboutNumbers() {
		const text = askNumbersMessage({ clock, range: rangeWords, waits, writing: active.length ? { average, peak } : null });

		conversationsStore.clearActiveConversation();
		await chatStore.sendMessage(text);
	}
</script>

<div class="flex flex-col {big ? 'gap-6' : 'gap-2'}" data-testid="model-activity">
	<!-- the controls (big view): the dates, what the model is doing now, and the wait chart switch, each on its own line -->
	<div class={big ? 'flex flex-col gap-3' : 'contents'} data-testid="model-activity-controls">
	{#if big}<ActivityRangePicker onpick={pickRange} range={day} />{/if}

	<div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-muted-foreground {big ? 'text-body' : 'text-caption'}" data-testid="model-activity-status">
		<span class="flex items-center gap-1.5">
			{#if day}
				<!-- the days are named once, on the picker's button above -->
				<span class="tabular-nums" data-testid="model-activity-recorded">{answered && !problem ? `Recorded ${recorded}% of the time` : ''}</span>
			{:else if failing}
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
			{#if !day}{latest?.wrote ?? 0} tok/s written · {latest?.read ?? 0} read · context {Math.round((latest?.context ?? 0) * 100)}%{/if}
		</span>
	</div>

	{#if big && !day && !showWait}
		<button aria-pressed="false" class="flex min-h-11 w-fit items-center gap-1.5 rounded-full border border-border px-3 text-caption text-muted-foreground lg:min-h-8" data-testid="model-activity-wait-chip" onclick={() => (showWait = !showWait)} type="button">
			<span class="size-2 rounded-full bg-[#3b6fd8]"></span>Wait for the first word
		</button>
	{/if}
	</div>

	<div class={big ? 'h-80 sm:h-96' : 'mb-4 h-28'} data-testid="model-activity-chart">
		{#if big && showWait}
			<WaitChart {clock} end={waitView.end} onback={() => (showWait = false)} points={waits?.firstWord?.points ?? []} start={waitView.start} />
		{:else if problem}
			<div class="flex h-full items-center justify-center text-center text-body-sm text-muted-foreground" data-testid="model-activity-problem">{problem}</div>
		{:else if range}
			<DayChart end={range.end} {gaps} onwait={big ? () => (showWait = true) : undefined} {points} start={range.start} />
		{:else}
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
		{/if}
	</div>

	{#if gapNote}
		<div class="text-caption text-muted-foreground" data-testid="model-activity-gaps">{gapNote}</div>
	{/if}

	{#if big}
		<div class="flex flex-col gap-4" data-testid="model-activity-numbers">
		<div class="grid grid-cols-1 gap-2 sm:grid-cols-3" data-testid="model-activity-stats">
			{#each [{ label: 'Fastest writing', value: `${peak.toFixed(1)} tok/s` }, { label: 'Average while writing', value: `${average.toFixed(1)} tok/s` }, { label: 'Time working', value: `${Math.round((active.length / Math.max(1, points.length)) * 100)}%` }] as stat (stat.label)}
				<div class="rounded-xl bg-muted p-3">
					<div class="text-caption text-muted-foreground">{stat.label}</div>

					<div class="text-title tabular-nums">{stat.value}</div>
				</div>
			{/each}
		</div>

		<ModelWaitCards bind:waits ask={waitQuery} {clock} />

		{#if waits}
			<Button class="min-h-11 w-fit lg:min-h-9" data-testid="model-activity-ask" onclick={askAboutNumbers} variant="secondary">Ask the model about these numbers</Button>
		{/if}
		</div>
	{/if}
</div>
