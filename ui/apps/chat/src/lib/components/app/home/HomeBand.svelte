<script lang="ts">
	/**
	 * A full-width band of Home with a slightly different background tone (the --surface-band token: a step off the page in light and in dark) and a soft
	 * wavy lower edge. Purely decorative: the wave is an aria-hidden SVG pattern that repeats, so it scales to every width and
	 * never makes the page scroll sideways. It has no animation and nothing in it can be focused.
	 */
	import type { Snippet } from 'svelte';

	let { children }: { children: Snippet } = $props();
</script>

<div class="w-full" data-testid="home-band">
	<div class="bg-(--surface-band) pb-10 pt-(--page-top) md:pt-8">
		<div class="mx-auto flex w-full max-w-5xl flex-col gap-10 px-4 md:px-8">
			{@render children()}
		</div>
	</div>

	<svg aria-hidden="true" class="block h-4 w-full" data-testid="home-wave" focusable="false">
		<defs>
			<pattern height="16" id="home-wave" patternUnits="userSpaceOnUse" width="96">
				<path class="fill-(--surface-band)" d="M0 0H96V6C72 16 72 16 48 6C24 -4 24 -4 0 6Z" />
			</pattern>
		</defs>

		<rect fill="url(#home-wave)" height="16" width="100%" />
	</svg>
</div>
