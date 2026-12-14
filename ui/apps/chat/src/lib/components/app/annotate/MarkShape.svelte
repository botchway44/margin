<script lang="ts">
	/** ONE mark drawn as SVG, from the same description the flatten burns into the picture (utils/picture/geometry.ts). */
	import { ANNOTATE_COLOUR, ANNOTATE_OUTLINE } from '#lib/constants/annotate.constants.ts';
	import { primitives } from '#lib/utils/picture/geometry.ts';
	import { type Mark } from '#lib/utils/annotate/model.ts';

	interface Props {
		mark: Mark;
		/** the badge number; null for a text mark */
		n: number | null;
		/** the size the picture is shown at, in pixels */
		width: number;
		height: number;
	}

	let { height, mark, n, width }: Props = $props();
	const parts = $derived(primitives(mark, n, width, height));
	const outlineExtra = $derived(Math.max(2, Math.round(Math.max(width, height) / 320)));
</script>

<g data-mark-id={mark.id} data-mark-kind={mark.kind}>
	{#each parts as p, i (i)}
		{#if p.t === 'rect'}
			{#if p.fill}
				<rect fill={p.colour ?? ANNOTATE_COLOUR} fill-opacity="0.3" height={p.h} width={p.w} x={p.x} y={p.y} />
			{/if}

			{#if p.width > 0}
				<rect
					fill="none"
					height={p.h}
					stroke={ANNOTATE_OUTLINE}
					stroke-width={p.width + outlineExtra}
					width={p.w}
					x={p.x}
					y={p.y}
				/>

				<rect
					fill="none"
					height={p.h}
					stroke={p.colour ?? ANNOTATE_COLOUR}
					stroke-width={p.width}
					width={p.w}
					x={p.x}
					y={p.y}
				/>
			{/if}
		{:else if p.t === 'ellipse'}
			<ellipse cx={p.cx} cy={p.cy} fill="none" rx={p.rx} ry={p.ry} stroke={ANNOTATE_OUTLINE} stroke-width={p.width + outlineExtra} />

			<ellipse cx={p.cx} cy={p.cy} fill="none" rx={p.rx} ry={p.ry} stroke={p.colour ?? ANNOTATE_COLOUR} stroke-width={p.width} />
		{:else if p.t === 'poly'}
			{@const pts = p.points.map(([x, y]) => `${x},${y}`).join(' ')}
			<polyline
				fill="none"
				points={pts}
				stroke={ANNOTATE_OUTLINE}
				stroke-linecap="round"
				stroke-linejoin="round"
				stroke-width={p.width + outlineExtra}
			/>

			<polyline
				fill="none"
				points={pts}
				stroke={p.colour ?? ANNOTATE_COLOUR}
				stroke-linecap="round"
				stroke-linejoin="round"
				stroke-width={p.width}
			/>
		{:else if p.t === 'badge'}
			<circle
				cx={p.x}
				cy={p.y}
				fill={p.colour ?? ANNOTATE_COLOUR}
				r={p.r}
				stroke={ANNOTATE_OUTLINE}
				stroke-width={Math.max(1, outlineExtra / 2)}
			/>

			<text
				dominant-baseline="central"
				fill="#ffffff"
				font-size={Math.round(p.r * 1.2)}
				font-weight="700"
				text-anchor="middle"
				x={p.x}
				y={p.y + p.r * 0.05}>{p.n}</text
			>
		{:else}
			<text
				dominant-baseline="hanging"
				fill={p.colour ?? ANNOTATE_COLOUR}
				font-size={p.size}
				font-weight="600"
				paint-order="stroke"
				stroke="#ffffff"
				stroke-width={Math.max(2, p.size / 5)}
				x={p.x}
				y={p.y}>{p.text}</text
			>
		{/if}
	{/each}
</g>
