<script lang="ts">
	/**
	 * The Runs tab of the side panel, present only on a scheduled run's own chat: the job's runs (the open one marked),
	 * what the run produced and which connectors it used.
	 */
	import RunStatus from './RunStatus.svelte';
	import InfiniteSentinel from '#lib/components/app/misc/InfiniteSentinel.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { LIST_ROW_CLASS } from '#lib/constants/css-classes.constants.ts';
	import { ROUTES } from '#lib/constants/index.ts';
	import { RouterService } from '#lib/services/router.service.ts';
	import { getJob, jobRunsPage, openRunChat } from '#lib/services/schedule.service.ts';
	import { connectorsStore } from '#lib/stores/connectors.svelte.ts';
	import type { ScheduledRunRef } from '#lib/types/database.d.ts';
	import { InfiniteList } from '#lib/utils/infinite-list.svelte.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { isLiveRun } from '#lib/utils/run-status.ts';
	import { railData, runKey } from '#lib/utils/schedule-runs.ts';
	import type { JobRow, RunRow } from '#lib/utils/schedule-tool.ts';
	import { resolve } from '$app/paths';
	import CircleIcon from 'phosphor-svelte/lib/CircleIcon';
	import PlugsConnectedIcon from 'phosphor-svelte/lib/PlugsConnectedIcon';
	import { onDestroy, onMount } from 'svelte';

	let { runRef: ref }: { runRef: ScheduledRunRef } = $props();

	let job = $state<JobRow | null>(null);
	// the job's runs, a page at a time; the poll refreshes only the newest page
	const runList = new InfiniteList<RunRow>((cursor) => jobRunsPage(ref.job, cursor), runKey, (run) => run.started);
	const runs = $derived(runList.items);
	/** the first answer has come: skeleton rows until then */
	let loaded = $state(false);
	let timer: ReturnType<typeof setTimeout> | undefined;

	$effect(() => {
		const jobId = ref.job;

		clearTimeout(timer);
		loaded = false;
		let stopped = false;

		runList.items = [];
		void runList.loadFirst();

		const load = async () => {
			try {
				job = await getJob(jobId);
				await runList.refreshHead();

				// the open run may be an older one: its outputs and connectors come from its own record
				for (let tries = 0; tries < 3 && runList.hasMore && !runList.items.some((run) => runKey(run) === ref.run); tries++) await runList.loadMore();

				loaded = true;
			} catch {
				// the tab keeps what it had; the chat itself is unaffected
			}
		};
		// every 10 s, every 2 s while a run is going: the pills change by themselves when it ends
		const loop = async () => {
			if (stopped) return;

			await load();
			timer = setTimeout(loop, runs.some((run) => isLiveRun(run.status)) ? 2_000 : 10_000);
		};

		void loop();

		return () => {
			stopped = true;
			clearTimeout(timer);
		};
	});
	// the connector names the run used come from the list; read it when the tab opens
	onMount(() => void connectorsStore.refresh());
	onDestroy(() => clearTimeout(timer));

	const data = $derived(railData(runs, job ?? {}, ref.run, connectorsStore.list));

	async function openRun(key: string) {
		if (key === ref.run) return;

		try {
			goto(RouterService.chat(await openRunChat(ref.job, key)));
		} catch {
			// stays on this run
		}
	}
</script>

<div class="flex h-full min-h-0 flex-col gap-5 overflow-y-auto p-4" data-testid="runs-tab">
	{#if job}
		<a class="block min-w-0 truncate self-start rounded-full bg-muted px-2.5 py-1 text-caption hover:text-foreground" data-testid="runs-tab-job" href="{resolve(ROUTES.SCHEDULED)}/{job.id}" onclick={(event) => { event.preventDefault(); goto(`${resolve(ROUTES.SCHEDULED)}/${job!.id}`); }}>{job.name}</a>
	{/if}

	{#if !loaded}
		<div aria-busy="true" data-testid="runs-tab-loading"><SkeletonRows count={3} gapClass="gap-0" rowClass="my-3 h-5 rounded-md" /></div>
	{/if}

	<ul class="flex flex-col">
		{#each data.rows as row (row.key)}
			<li>
				<button class="flex w-full items-center gap-2 text-left text-body-sm {LIST_ROW_CLASS} {row.current ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'}" data-current={row.current} data-testid="runs-tab-run" onclick={() => openRun(row.key)} type="button">
					<span class="min-w-0 flex-1 truncate">{row.label}</span>

					<RunStatus status={row.status} testid="runs-tab-run-status" />

					{#if row.update}
						<CircleIcon aria-label="Produced an update" class="shrink-0 text-primary" size={10} weight="fill" />
					{/if}
				</button>
			</li>
		{/each}
	</ul>

	<InfiniteSentinel list={runList} rowClass="h-11" rows={2} testid="runs-tab" />

	{#if data.outputs.length}
		<div data-testid="runs-tab-outputs">
			<h3 class="mb-1 text-label font-medium">Outputs</h3>

			<ul class="flex flex-col gap-1 text-body-sm">
				{#each data.outputs as output (output.url ?? output.path ?? output.name)}
					<li class="truncate">
						{#if output.url}
							<a class="underline underline-offset-2" href={output.url} rel="noreferrer" target="_blank">{output.name}</a>
						{:else}
							<span class="text-muted-foreground">{output.name}</span>
						{/if}
					</li>
				{/each}
			</ul>
		</div>
	{/if}

	{#if data.connectors.length}
		<div data-testid="runs-tab-connectors">
			<h3 class="mb-1 text-label font-medium">Used in this session</h3>

			<ul class="flex flex-wrap gap-2">
				{#each data.connectors as connector (connector.id)}
					<li class="flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 text-caption" data-connector={connector.id}>
						<PlugsConnectedIcon size={14} />

						{connector.label}
					</li>
				{/each}
			</ul>
		</div>
	{/if}
</div>
