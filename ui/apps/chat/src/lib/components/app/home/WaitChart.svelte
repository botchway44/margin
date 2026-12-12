<script lang="ts">
	/**
	 * The wait for the first word, one dot per chat send over the range the chart shows (same data as the cards beside it). Seconds, not tok/s, so it
	 * replaces the speed lines while it is on (the library chart has one scale). A send that was paused or asleep is a faint ring pinned to the top
	 * (never hidden); the readout under the pointer has its real numbers: first word, writing speed, total.
	 */
	import { pointWords, waitWords, type WaitPoint } from '#lib/utils/model-waits.ts';

	let { clock, end, onback, points, start }: { clock: (t: number) => string; end: number; onback: () => void; points: WaitPoint[]; start: number } = $props();

	const WIDTH = 1000;
	const HEIGHT = 288;
	const PAD = 8;
	let hover = $state<WaitPoint | null>(null);

	// the scale fits the sends that really waited; a paused one would flatten the rest
	const top = $derived(Math.max(1000, ...points.filter((p) => !p.paused).map((p) => p.ms)) * 1.15);
	const x = (t: number) => PAD + ((t - start) / Math.max(1, end - start)) * (WIDTH - 2 * PAD);
	const y = (p: WaitPoint) => HEIGHT - PAD - (Math.min(p.ms, top) / top) * (HEIGHT - 2 * PAD);
	const line = $derived(points.filter((p) => !p.paused).map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)} ${y(p).toFixed(1)}`).join(' '));

	function move(e: PointerEvent & { currentTarget: SVGSVGElement }) {
		const box = e.currentTarget.getBoundingClientRect();
		const t = start + ((e.clientX - box.left) / box.width) * (end - start);

		hover = points.reduce<WaitPoint | null>((best, p) => (!best || Math.abs(p.t - t) < Math.abs(best.t - t) ? p : best), null);
	}
</script>

<div class="flex h-full flex-col gap-2" data-testid="wait-chart">
	<div class="flex flex-wrap items-center justify-between gap-2 text-caption text-muted-foreground">
		<div class="flex flex-wrap gap-2">
			<button aria-pressed="true" class="flex min-h-11 items-center gap-1.5 rounded-full border border-border px-3 text-foreground lg:min-h-8" data-testid="model-activity-wait-chip" onclick={onback} type="button">
				<span class="size-2 rounded-full bg-[#3b6fd8]"></span>Wait for the first word
			</button>

			{#each [{ color: '#3b6fd8', label: 'Writing' }, { color: '#9ca3af', label: 'Reading the chat' }] as item (item.label)}
				<button aria-pressed="false" class="flex min-h-11 items-center gap-1.5 rounded-full border border-border px-3 opacity-60 lg:min-h-8" data-testid="wait-chart-speed-chip" onclick={onback} type="button">
					<span style:background={item.color} class="size-2 rounded-full"></span>{item.label}
				</button>
			{/each}
		</div>

		<span data-testid="wait-chart-readout" class="tabular-nums">
		{#if hover}{clock(hover.t)} · {pointWords(hover)}{:else}Tallest dot {waitWords(top / 1.15)} · one dot per chat send{/if}
		</span>
	</div>

	<svg aria-label="Wait for the first word, one dot per chat send" class="min-h-0 w-full flex-1 touch-pan-y" onpointerleave={() => (hover = null)} onpointermove={move} preserveAspectRatio="none" role="img" viewBox="0 0 {WIDTH} {HEIGHT}">
		<line class="stroke-border" stroke-dasharray="3 5" vector-effect="non-scaling-stroke" x1="0" x2={WIDTH} y1={HEIGHT - PAD} y2={HEIGHT - PAD} />

		{#if line}<path class="fill-none stroke-[#3b6fd8]/50" d={line} stroke-width="1.5" vector-effect="non-scaling-stroke" />{/if}

		{#each points as p (p.t)}
			{#if p.paused}
				<circle class="fill-none stroke-[#9ca3af]" cx={x(p.t)} cy={y(p)} data-testid="wait-dot-paused" opacity="0.6" r="6" stroke-width="2" vector-effect="non-scaling-stroke" />
			{:else}
				<circle class="fill-[#3b6fd8]" cx={x(p.t)} cy={y(p)} data-testid="wait-dot" r="4" />
			{/if}
		{/each}
	</svg>

	<div class="flex justify-between text-caption text-muted-foreground tabular-nums"><span>{clock(start)}</span><span>{clock(end)}</span></div>

	{#if points.length === 0}<div class="text-center text-body-sm text-muted-foreground">No chat sends in this range</div>{/if}
</div>
