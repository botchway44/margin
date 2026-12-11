<script lang="ts">
	import { colorLevelTextClass } from './context-gauge';
	import { CONTEXT_GAUGE_DIAL_SIZES } from '#lib/constants/index.ts';
	import { ColorLevel } from '#lib/enums/index.ts';

	interface Props {
		percent: number | null;
		level: ColorLevel;
		/** sm inline, md a phone's inline touch target, key the icon of a phone's corner key */
		size?: keyof typeof CONTEXT_GAUGE_DIAL_SIZES;
	}

	let { level, percent, size = 'sm' }: Props = $props();

	const dial = $derived(CONTEXT_GAUGE_DIAL_SIZES[size]);
	const center = $derived(dial.grid / 2);
	const circumference = $derived(2 * Math.PI * dial.radius);

	// on the key, at rest, the arc takes the icon colour of the key, not the muted one
	const strokeLevelClass = $derived(
		size === 'key' && level !== ColorLevel.COMPACTING && level !== ColorLevel.CRITICAL
			? 'text-accent-foreground'
			: colorLevelTextClass(level)
	);
</script>

<svg class={dial.sizeClass} fill="none" viewBox="0 0 {dial.grid} {dial.grid}">
	<circle
		cx={center}
		cy={center}
		r={dial.radius}
		stroke="currentColor"
		stroke-opacity={dial.trackOpacity}
		stroke-width={dial.strokeWidth}
	/>

	<circle
		class="transition-colors duration-300 {strokeLevelClass}"
		cx={center}
		cy={center}
		r={dial.radius}
		stroke="currentColor"
		stroke-dasharray={circumference}
		stroke-dashoffset={percent !== null ? circumference * (1 - Math.min(percent, 100) / 100) : circumference}
		stroke-linecap="round"
		stroke-width={dial.strokeWidth}
		transform="rotate(-90 {center} {center})"
	/>
	<!-- the shape that says the level without colour: a dashed inner ring = will compact, a filled centre = being trimmed -->
	{#if level === ColorLevel.COMPACTING}
		<circle cx={center} cy={center} data-testid="dial-compacting" r={Math.max(2, dial.radius - dial.strokeWidth - 1)} stroke="currentColor" stroke-dasharray="1.5 1.5" stroke-width="1" class="text-muted-foreground" />
	{:else if level === ColorLevel.CRITICAL}
		<circle class="text-fg-danger" cx={center} cy={center} data-testid="dial-critical" fill="currentColor" r={Math.max(1.5, dial.radius / 3)} />
	{/if}
</svg>
