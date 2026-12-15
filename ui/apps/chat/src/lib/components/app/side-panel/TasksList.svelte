<script lang="ts">
	/** The Tasks view: what is not done yet; a task opens on its own page. */
	import Loadable from '#lib/components/app/misc/Loadable.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { LIST_ROW_CLASS } from '#lib/constants/css-classes.constants.ts';
	import { openTask } from '#lib/services/task-nav.ts';
	import type { PanelHome } from '#lib/utils/panel-home.svelte.ts';
	import CheckSquareOffsetIcon from 'phosphor-svelte/lib/CheckSquareOffsetIcon';
	import ListChecksIcon from 'phosphor-svelte/lib/ListChecksIcon';
	import QuestionIcon from 'phosphor-svelte/lib/QuestionIcon';

	let { home }: { home: PanelHome } = $props();

	const tasks = $derived((home.snap?.tasks ?? []).filter((t) => t.status !== 'done'));
</script>

<div class="h-full overflow-auto p-2" data-testid="side-tasks">
	<Loadable back={false} onretry={() => home.load()} state={{ count: tasks.length, failed: home.snap !== null && home.snap.tasks === null, loaded: home.snap !== null }} testid="side-tasks" what="the tasks">
		{#snippet skeleton()}<SkeletonRows count={5} rowClass="h-[3.25rem] rounded-lg" />{/snippet}

		{#if tasks.length === 0}<p class="p-2 text-body-sm text-muted-foreground">Nothing on the list. When a chat has work in it, I put it here.</p>{/if}

		{#each tasks as t (t.id)}
			{@const needs = t.status === 'review' || t.status === 'input'}
			<button class="flex w-full min-w-0 items-center gap-2.5 text-left {LIST_ROW_CLASS}" onclick={() => openTask(t)} type="button">
				<span class="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted">
					{#if t.status === 'input'}<QuestionIcon size={16} />{:else if t.status === 'review'}<CheckSquareOffsetIcon size={16} />{:else}<ListChecksIcon size={16} />{/if}
				</span>

				<span class="min-w-0 flex-1">
					<span class="block truncate text-body-sm">{t.title}</span>

					<span class="block truncate text-caption {needs ? 'text-primary' : 'text-muted-foreground'}">{t.status === 'input' ? 'Needs your input' : t.status === 'review' ? 'For you to review' : t.status === 'doing' ? (t.job ? 'Scheduled' : 'Working on it') : 'To do'}</span>
				</span>
			</button>
		{/each}
	</Loadable>
</div>
