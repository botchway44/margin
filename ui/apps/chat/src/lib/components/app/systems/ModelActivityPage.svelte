<script lang="ts">
	/**
	 * Model activity, as a full page (it was a dialog that outgrew its box): writing and reading speed, the wait before an
	 * answer starts, and the days the model ran, kept 30 days. One header, then the chart's controls, the chart and the numbers
	 * (all in ModelActivityChart's big view). The way back is the breadcrumb: this page is only opened from Systems.
	 */
	import ModelActivityChart from '#lib/components/app/home/ModelActivityChart.svelte';
	import { ROUTES } from '#lib/constants/index.ts';
	import { resolve } from '$app/paths';
</script>

<div class="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 pb-16 pt-(--page-top) md:px-8 md:pt-8" data-testid="model-activity-page">
	<nav class="text-body-sm text-muted-foreground" data-testid="model-activity-breadcrumb">
		<a class="inline-flex min-h-11 items-center hover:text-foreground lg:min-h-0" data-testid="model-activity-back" href={resolve(ROUTES.SYSTEMS)}>Systems</a>

		<span aria-hidden="true"> / </span>

		<span class="text-foreground">Model activity</span>
	</nav>

	<header class="flex flex-col gap-1" data-testid="model-activity-header">
		<h1 class="font-serif text-display font-normal tracking-tight">Model activity</h1>

		<p class="text-body-sm text-muted-foreground">Writing and reading speed, and the wait before an answer starts, recorded for the last 30 days.</p>
	</header>

	<ModelActivityChart big />
</div>
