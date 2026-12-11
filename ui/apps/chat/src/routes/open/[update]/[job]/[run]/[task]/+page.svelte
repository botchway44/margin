<script lang="ts">
	/** Where a margin:// link lands (a notification's click, desktop/deeplink.js): it opens the item itself (a run's chat, a task, a job) and replaces this page in the history, so Back never returns to it. */
	import { APP_NAME, ROUTES } from '#lib/constants/index.ts';
	import { openUpdateTarget } from '#lib/services/update-nav.ts';
	import { markUpdatesRead } from '#lib/services/updates.service.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { linkTarget } from '#lib/utils/open-link.ts';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { onMount } from 'svelte';

	let note = $state('');

	onMount(async () => {
		const target = linkTarget(page.params);

		if (target.kind === 'home') return void (await goto(resolve(ROUTES.HOME), { replace: true }));

		try {
			void markUpdatesRead([target.update]).catch(() => {});
			note = (await openUpdateTarget({ job: target.job, run: target.run, task: target.task }, { replace: true })) ?? '';
		} catch (error) {
			note = error instanceof Error ? error.message : String(error);
		}
	});
</script>

<svelte:head>
	<title>Opening - {APP_NAME}</title>
</svelte:head>

<div class="mx-auto flex w-full max-w-3xl flex-col gap-3 px-4 pt-(--page-top) md:px-8 md:pt-8" data-testid="open-link">
	<h1 class="font-serif text-display font-normal tracking-tight">Opening</h1>

	{#if note}
		<p class="text-body-sm text-muted-foreground" data-testid="open-link-note">{note} <a class="underline" href={resolve(ROUTES.HOME)}>Back to Home</a></p>
	{/if}
</div>
