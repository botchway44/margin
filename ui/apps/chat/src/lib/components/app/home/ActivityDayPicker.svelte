<script lang="ts">
	/**
	 * One control for looking at a past day of the model's activity (C-237): earlier day, the date, later day, and a way
	 * back to live. `day` null means live (Today). The store keeps 30 days, so the date input stops there.
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { clampDay, fromInputValue, HISTORY_DAYS, isSameDay, shiftDay, toInputValue } from '#lib/utils/activity-days.ts';
	import CaretLeftIcon from 'phosphor-svelte/lib/CaretLeftIcon';
	import CaretRightIcon from 'phosphor-svelte/lib/CaretRightIcon';

	interface Props {
		day: Date | null;
		onpick: (day: Date | null) => void;
	}

	let { day, onpick }: Props = $props();

	const now = new Date();
	const newest = toInputValue(now);
	const oldest = toInputValue(shiftDay(now, -HISTORY_DAYS));
	const shown = $derived(toInputValue(day ?? now));

	/** today is live, never a "past day" that stops updating */
	function pick(wanted: Date) {
		const clamped = clampDay(wanted, new Date());

		onpick(isSameDay(clamped, new Date()) ? null : clamped);
	}

	const atOldest = $derived(shown <= oldest);
</script>

<div class="flex flex-wrap items-center gap-2" data-testid="activity-day-picker">
	<Button aria-label="Earlier day" class="size-11 lg:size-9" data-testid="activity-day-prev" disabled={atOldest} onclick={() => pick(shiftDay(day ?? new Date(), -1))} size="icon" variant="secondary">
		<CaretLeftIcon size={16} />
	</Button>

	<input
		aria-label="Day to look at"
		class="min-h-11 rounded-md border border-input bg-background px-3 text-body-sm text-foreground lg:min-h-9"
		data-testid="activity-day-input"
		max={newest}
		min={oldest}
		onchange={(e) => {
			const picked = fromInputValue(e.currentTarget.value);

			if (picked) pick(picked);
		}}
		type="date"
		value={shown}
	/>

	<Button aria-label="Later day" class="size-11 lg:size-9" data-testid="activity-day-next" disabled={!day} onclick={() => pick(shiftDay(day ?? new Date(), 1))} size="icon" variant="secondary">
		<CaretRightIcon size={16} />
	</Button>

	{#if day}
		<Button class="min-h-11 lg:min-h-9" data-testid="activity-day-today" onclick={() => onpick(null)} variant="secondary">Today</Button>
	{/if}
</div>
