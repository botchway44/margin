<script lang="ts">
	/**
	 * One finished day, or a range of days, of the model's activity, drawn still (the live chart always ends at "now", so a past day cannot use it).
	 * Writing and reading lines over the whole local day, hour marks along the bottom, "Not recording" shaded, and a readout
	 * under the finger or pointer. The two toggles match the live chart's legend.
	 */
	import { dayChartGeometry } from '#lib/utils/day-chart.ts';

	interface Point {
		t: number;
		wrote: number;
		read: number;
	}

	interface Gap {
		from: number;
		to: number;
	}

	interface Props {
		points: Point[];
		gaps: Gap[];
		start: number;
		end: number;
		/** the chip that swaps these lines for the wait for the first word sits in this row, with the other two */
		onwait?: () => void;
	}

	let { end, gaps, onwait, points, start }: Props = $props();

	const WIDTH = 1000;
	const HEIGHT = 288;
	let writing = $state(true);
	let reading = $state(true);
	let hover = $state<Point | null>(null);

	/** one day or several: the words say "day" only for one */
	const several = $derived(end - start > 25 * 3600);
	const geometry = $derived(dayChartGeometry({ end, gaps, height: HEIGHT, points, reading, start, width: WIDTH, writing }));
	const clock = (t: number) => new Date(t * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

	function move(e: PointerEvent & { currentTarget: SVGSVGElement }) {
		const box = e.currentTarget.getBoundingClientRect();
		const t = start + ((e.clientX - box.left) / box.width) * (end - start);

		hover = points.reduce<Point | null>((best, p) => (!best || Math.abs(p.t - t) < Math.abs(best.t - t) ? p : best), null);
	}
</script>

<div class="flex h-full flex-col gap-2" data-testid="day-chart">
	<div class="flex flex-wrap items-center justify-between gap-2 text-caption text-muted-foreground">
		<div class="flex gap-2">
			{#each [{ color: '#3b6fd8', label: 'Writing', on: writing, toggle: () => (writing = !writing) }, { color: '#9ca3af', label: 'Reading the chat', on: reading, toggle: () => (reading = !reading) }] as item (item.label)}
				<button aria-pressed={item.on} class="flex min-h-11 items-center gap-1.5 rounded-full border border-border px-3 lg:min-h-8 {item.on ? 'text-foreground' : 'opacity-60'}" data-testid="day-chart-toggle" onclick={item.toggle} type="button">
					<span style:background={item.color} class="size-2 rounded-full"></span>{item.label}
				</button>
			{/each}

			{#if onwait}
				<button aria-pressed="false" class="flex min-h-11 items-center gap-1.5 rounded-full border border-border px-3 opacity-60 lg:min-h-8" data-testid="model-activity-wait-chip" onclick={onwait} type="button">
					<span class="size-2 rounded-full bg-[#3b6fd8]"></span>Wait for the first word
				</button>
			{/if}
		</div>

		<span class="tabular-nums" data-testid="day-chart-readout">
			{#if hover}{clock(hover.t)} · {hover.wrote} tok/s written · {hover.read} read{:else}Peak {geometry.top.toFixed(1)} tok/s{/if}
		</span>
	</div>

	<svg aria-label="Writing and reading speed over {several ? 'the days' : 'the day'}" class="min-h-0 w-full flex-1 touch-pan-y" onpointerleave={() => (hover = null)} onpointermove={move} preserveAspectRatio="none" role="img" viewBox="0 0 {WIDTH} {HEIGHT}">
		{#each geometry.gaps as gap (gap.x)}
			<rect class="fill-muted" data-testid="day-chart-gap" height={HEIGHT} width={gap.width} x={gap.x} y="0" />
		{/each}

		{#each geometry.ticks as tick (tick.x)}
			<line class="stroke-border" stroke-dasharray="3 5" vector-effect="non-scaling-stroke" x1={tick.x} x2={tick.x} y1="0" y2={HEIGHT} />
		{/each}

		{#if geometry.reading}<path class="fill-none stroke-[#9ca3af]" d={geometry.reading} stroke-width="2" vector-effect="non-scaling-stroke" />{/if}

		{#if geometry.writing}<path class="fill-none stroke-[#3b6fd8]" d={geometry.writing} stroke-width="2" vector-effect="non-scaling-stroke" />{/if}
	</svg>

	<div class="relative h-4 text-caption text-muted-foreground" data-testid="day-chart-axis">
		{#each geometry.ticks as tick, i (tick.x)}
			{#if tick.label}<span style:left="{(tick.x / WIDTH) * 100}%" class="absolute whitespace-nowrap tabular-nums {tick.x > 0 ? '-translate-x-1/2' : ''} {i % 2 ? 'max-sm:hidden' : ''}">{tick.label}</span>{/if}
		{/each}
	</div>

	{#if points.length === 0}<div class="text-center text-body-sm text-muted-foreground">No activity recorded {several ? 'in these days' : 'this day'}</div>{/if}
</div>
