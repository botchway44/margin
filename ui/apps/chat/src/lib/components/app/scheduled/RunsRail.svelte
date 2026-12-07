<script lang="ts">
	/**
	 * The Runs rail beside a chat that holds a scheduled run: the job's runs (the open one marked), what the run
	 * produced and which connectors it used. It sits in the page's column from 1024px up and slides over the chat
	 * below that, behind a key at the top right.
	 */
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import { ROUTES } from '#lib/constants/index.ts';
	import { allJobRuns, getJob, openRunChat } from '#lib/services/schedule.service.ts';
	import { RouterService } from '#lib/services/router.service.ts';
	import { conversationsStore } from '#lib/stores/index.ts';
	import { runsRail, RUNS_RAIL_MIN } from '#lib/stores/runs-rail.svelte.ts';
	import PanelResizeHandle from '#lib/components/app/side-panel/PanelResizeHandle.svelte';
	import { LIST_ROW_CLASS } from '#lib/constants/css-classes.constants.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { CONNECTOR_LABELS, railData } from '#lib/utils/schedule-runs.ts';
	import type { JobRow, RunRow } from '#lib/utils/schedule-tool.ts';
	import CalendarBlankIcon from 'phosphor-svelte/lib/CalendarBlankIcon';
	import CheckSquareIcon from 'phosphor-svelte/lib/CheckSquareIcon';
	import CircleIcon from 'phosphor-svelte/lib/CircleIcon';
	import EnvelopeSimpleIcon from 'phosphor-svelte/lib/EnvelopeSimpleIcon';
	import FolderIcon from 'phosphor-svelte/lib/FolderIcon';
	import SidebarSimpleIcon from 'phosphor-svelte/lib/SidebarSimpleIcon';
	import UserIcon from 'phosphor-svelte/lib/UserIcon';
	import XIcon from 'phosphor-svelte/lib/XIcon';
	import { resolve } from '$app/paths';
	import { onDestroy } from 'svelte';

	const ref = $derived(conversationsStore.activeConversation?.scheduledRun);
	const icons = { calendar: CalendarBlankIcon, contacts: UserIcon, drive: FolderIcon, gmail: EnvelopeSimpleIcon, tasks: CheckSquareIcon };

	let job = $state<JobRow | null>(null);
	let runs = $state<RunRow[]>([]);
	/** the first answer has come: skeleton rows until then */
	let loaded = $state(false);
	let handle = $state<PanelResizeHandle | null>(null);
	const dragging = $derived(handle?.isDragging() ?? false);
	$effect(() => {
		runsRail.active = Boolean(ref);

		return () => (runsRail.active = false);
	});
	let timer: ReturnType<typeof setInterval> | undefined;

	$effect(() => {
		const jobId = ref?.job;

		clearInterval(timer);
		loaded = false;

		if (!jobId) return;

		const load = async () => {
			try {
				job = await getJob(jobId);
				runs = await allJobRuns(jobId);
				loaded = true;
			} catch {
				// the rail keeps what it had; the chat itself is unaffected
			}
		};

		void load();
		timer = setInterval(load, 10_000);
	});
	onDestroy(() => clearInterval(timer));

	const data = $derived(railData(runs, job ?? {}, ref?.run ?? ''));

	async function openRun(key: string) {
		if (!ref || key === ref.run) return;

		try {
			goto(RouterService.chat(await openRunChat(ref.job, key)));
		} catch {
			// stays on this run
		}
	}
</script>

{#if ref}
	{#if !runsRail.open}
		<button aria-label="Show runs" class="fixed top-(--corner-control-top) right-4 z-30 flex size-10 items-center justify-center rounded-full border bg-background text-muted-foreground hover:text-foreground md:top-3" data-testid="runs-rail-open" onclick={() => (runsRail.open = true)} type="button">
			<SidebarSimpleIcon size={18} />
		</button>
	{:else}
		<aside style:width="{runsRail.clamp(runsRail.width)}px" class="fixed inset-y-0 right-0 z-40 flex max-w-full flex-col border-l border-border bg-background lg:sticky lg:top-0 lg:z-auto lg:h-dvh lg:shrink-0 {dragging ? 'select-none' : ''}" data-testid="runs-rail">
			<PanelResizeHandle bind:this={handle} label="Resize the Runs panel" max={runsRail.maxWidth()} min={RUNS_RAIL_MIN} onresize={(w) => runsRail.resize(w)} onsave={() => runsRail.saveWidth()} testid="runs-rail-handle" width={runsRail.width} />

			<div class="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4" data-testid="runs-rail-body">
			<div class="flex items-center justify-between gap-2" data-testid="runs-rail-header">
				<h2 class="shrink-0 text-title">Runs</h2>

				<div class="flex min-w-0 flex-1 items-center justify-end gap-1">
					{#if job}
						<a class="block min-w-0 truncate rounded-full bg-muted px-2.5 py-1 text-caption hover:text-foreground" data-testid="runs-rail-job" href="{resolve(ROUTES.SCHEDULED)}/{job.id}" onclick={(event) => { event.preventDefault(); goto(`${resolve(ROUTES.SCHEDULED)}/${job!.id}`); }}>{job.name}</a>
					{/if}

					<button aria-label="Hide runs" class="flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-foreground" data-testid="runs-rail-close" onclick={() => (runsRail.open = false)} type="button">
						<XIcon size={16} />
					</button>
				</div>
			</div>

			{#if !loaded}
				<div class="flex flex-col" data-testid="runs-rail-loading">
					{#each [0, 1, 2] as n (n)}<div class="flex min-h-11 items-center px-3"><SkeletonBlock class="h-4 w-full" /></div>{/each}
				</div>
			{/if}

			<ul class="flex flex-col">
				{#each data.rows as row (row.key)}
					<li>
						<button class="flex w-full items-center gap-2 text-left text-body-sm {LIST_ROW_CLASS} {row.current ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'}" data-current={row.current} data-testid="runs-rail-run" onclick={() => openRun(row.key)} type="button">
							<span class="min-w-0 flex-1 truncate">{row.label}</span>

							{#if row.failed}
								<span class="shrink-0 text-caption text-destructive">Failed</span>
							{:else if row.update}
								<CircleIcon aria-label="Produced an update" class="shrink-0 text-primary" size={10} weight="fill" />
							{/if}
						</button>
					</li>
				{/each}
			</ul>

			{#if data.outputs.length}
				<div data-testid="runs-rail-outputs">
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
				<div data-testid="runs-rail-connectors">
					<h3 class="mb-1 text-label font-medium">Used in this session</h3>

					<ul class="flex flex-wrap gap-2">
						{#each data.connectors as connector (connector)}
							{@const Icon = icons[connector]}

							<li class="flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 text-caption" data-connector={connector}>
								<Icon size={14} />

								{CONNECTOR_LABELS[connector]}
							</li>
						{/each}
					</ul>
				</div>
			{/if}
			</div>
		</aside>
	{/if}
{/if}
