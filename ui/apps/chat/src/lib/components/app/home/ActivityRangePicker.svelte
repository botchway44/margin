<script lang="ts">
	/**
	 * One control for choosing which days of the model's activity to look at (C-280): a button that says the range
	 * ("8 Dec to 12 Dec", the year only when the two dates are in different years) and opens a calendar. Three quick
	 * choices (Today, 7 days, 30 days) and a month grid: the first tap is the first day, the second tap is the last.
	 * `range` null means live (Today). The store keeps 30 days, so earlier days and the future are switched off, and a
	 * range longer than 30 days is cut with a sentence that says so (shown under the button until the next choice).
	 * The calendar is a Popover (not a scrim), so the chart under it keeps drawing as before.
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import * as Popover from '@ggml-org/llama-ui/ui/popover';
	import { isSameDay } from '#lib/utils/activity-days.ts';
	import {
		type ActivityRange,
		isToday,
		pickerBounds,
		pickInRange,
		presetRange,
		PRESETS,
		rangeLabel
	} from '#lib/utils/activity-range.ts';
	import {
		inRange,
		isDisabled,
		monthGrid,
		monthLabel,
		moveFocus,
		type Picking,
		shiftMonth,
		weekdayNames
	} from '#lib/utils/calendar-grid.ts';
	import CalendarBlankIcon from 'phosphor-svelte/lib/CalendarBlankIcon';
	import CaretLeftIcon from 'phosphor-svelte/lib/CaretLeftIcon';
	import CaretRightIcon from 'phosphor-svelte/lib/CaretRightIcon';
	import { tick, untrack } from 'svelte';

	interface Props {
		range: ActivityRange | null;
		onpick: (range: ActivityRange | null) => void;
	}

	let { onpick, range }: Props = $props();

	const now = new Date();
	const { max, min } = pickerBounds(now);
	const names = weekdayNames();

	let open = $state(false);
	let picking = $state<Picking>({ from: null, to: null });
	let hover = $state<Date | null>(null);
	/** the sentence about the last choice (a range cut to 30 days), shown under the button */
	let note = $state('');
	let view = $state(untrack(() => ({ month: (range?.to ?? now).getMonth(), year: (range?.to ?? now).getFullYear() })));
	let focused = $state(untrack(() => range?.to ?? now));
	let grid: HTMLDivElement | undefined = $state();

	const label = $derived(range && !isToday(range, now) ? rangeLabel(range) : 'Today');
	const weeks = $derived(monthGrid(view.year, view.month));
	// what the grid paints: the half-made range while choosing, else the chosen one
	const shown = $derived<Picking>(picking.from ? picking : range ? { from: range.from, to: range.to } : { from: now, to: now });
	const atFirstMonth = $derived(view.year === min.getFullYear() && view.month === min.getMonth());
	const atLastMonth = $derived(view.year === max.getFullYear() && view.month === max.getMonth());
	const hint = $derived(picking.from ? 'Now pick the last day, or tap the same day again to see just that day.' : 'Pick the first day.');

	function apply(next: ActivityRange) {
		onpick(isToday(next, new Date()) ? null : next);
		picking = { from: null, to: null };
		hover = null;
		open = false;
	}

	function choose(day: Date) {
		const result = pickInRange(picking, day, new Date());

		picking = result.picking;

		// the sentence about the last finished choice stays through a half-made pick; only a finished range replaces it
		if (!result.range) return;

		note = result.note;
		apply(result.range);
	}

	// closing the calendar in the middle of a pick drops that pick and the old sentence with it (the person moved on)
	$effect(() => {
		if (open) return;

		untrack(() => {
			if (!picking.from) return;

			picking = { from: null, to: null };
			hover = null;
			note = '';
		});
	});

	function choosePreset(days: number) {
		note = '';
		apply(presetRange(days, new Date()));
	}

	function step(by: number) {
		view = shiftMonth(view.year, view.month, by);
	}

	async function focusDay(day: Date) {
		focused = day;
		view = { month: day.getMonth(), year: day.getFullYear() };
		await tick();
		grid?.querySelector<HTMLElement>(`[data-day="${day.getTime()}"]`)?.focus();
	}

	function onkeydown(e: KeyboardEvent) {
		const target = moveFocus(focused, e.key, min, max);

		if (!target) return;

		e.preventDefault();
		void focusDay(target);
	}

	function onopen(e: Event) {
		// land on the chosen day (or today) instead of the first button, so the arrows start from something meaningful
		e.preventDefault();
		picking = { from: null, to: null };
		const start = range?.to ?? now;

		void focusDay(start < min ? min : start > max ? max : start);
	}

	const cls = (day: Date) => {
		const edge = (shown.from && isSameDay(day, shown.from)) || (shown.to && isSameDay(day, shown.to));

		if (edge) return 'bg-primary text-primary-foreground';

		return inRange(day, shown, hover) ? 'bg-muted text-foreground' : 'text-foreground hover:bg-muted';
	};
</script>

<div class="flex flex-col gap-1" data-testid="activity-range-picker">
	<Popover.Root bind:open>
		<Popover.Trigger>
			{#snippet child({ props })}
				<Button {...props} aria-label="Dates to look at: {label}" class="min-h-11 w-fit justify-start gap-2 lg:min-h-9" data-testid="activity-range-trigger" variant="secondary">
					<CalendarBlankIcon size={16} />

					<span data-testid="activity-range-label">{label}</span>
				</Button>
			{/snippet}
		</Popover.Trigger>

		<Popover.Content align="start" class="w-[min(21.5rem,calc(100vw-1rem))] p-3" data-testid="activity-range-popover" onOpenAutoFocus={onopen}>
			<div class="flex flex-col gap-3">
				<div aria-label="Quick choices" class="flex gap-2" role="group">
					{#each PRESETS as preset (preset.days)}
						<Button class="min-h-11 flex-1 lg:min-h-9" data-testid="activity-range-preset" onclick={() => choosePreset(preset.days)} size="sm" variant="secondary">{preset.label}</Button>
					{/each}
				</div>

				<div class="flex items-center justify-between">
					<Button aria-label="Earlier month" class="size-11 lg:size-9" data-testid="activity-range-prev" disabled={atFirstMonth} onclick={() => step(-1)} size="icon" variant="ghost">
						<CaretLeftIcon size={16} />
					</Button>

					<div aria-live="polite" class="text-body-sm font-medium" data-testid="activity-range-month">{monthLabel(view.year, view.month)}</div>

					<Button aria-label="Later month" class="size-11 lg:size-9" data-testid="activity-range-next" disabled={atLastMonth} onclick={() => step(1)} size="icon" variant="ghost">
						<CaretRightIcon size={16} />
					</Button>
				</div>

				<div bind:this={grid} aria-label={monthLabel(view.year, view.month)} class="flex flex-col" {onkeydown} role="grid" tabindex="-1">
					<div class="grid grid-cols-7" role="row">
						{#each names as name (name)}
							<div class="py-1 text-center text-caption text-muted-foreground" role="columnheader">{name}</div>
						{/each}
					</div>

					{#each weeks as week (week[0].getTime())}
						<div class="grid grid-cols-7" role="row">
							{#each week as day (day.getTime())}
								<div class="flex justify-center" role="gridcell">
									{#if day.getMonth() === view.month}
										<button
											aria-label={new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', weekday: 'long', year: 'numeric' }).format(day)}
											aria-pressed={(shown.from && isSameDay(day, shown.from)) || (shown.to && isSameDay(day, shown.to)) ? true : false}
											class="size-11 rounded-md text-body-sm tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-30 lg:size-9 {cls(day)} {isSameDay(day, now) ? 'font-semibold underline underline-offset-4' : ''}"
											data-day={day.getTime()}
											data-testid="activity-range-day"
											disabled={isDisabled(day, min, max)}
											onclick={() => choose(day)}
											onfocus={() => (focused = day)}
											onpointerenter={() => (hover = picking.from ? day : null)}
											tabindex={isSameDay(day, focused) ? 0 : -1}
											type="button"
										>
											{day.getDate()}
										</button>
									{/if}
								</div>
							{/each}
						</div>
					{/each}
				</div>

				<div class="text-caption text-muted-foreground" data-testid="activity-range-hint">{hint}</div>
			</div>
		</Popover.Content>
	</Popover.Root>

	{#if note}
		<div class="text-caption text-muted-foreground" data-testid="activity-range-note" role="status">{note}</div>
	{/if}
</div>
