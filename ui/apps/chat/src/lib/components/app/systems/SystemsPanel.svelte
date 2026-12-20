<script lang="ts">
	/** The control panel for the parts of the app (model, store, sandbox, traces, search, approvals, logs). Shown when its fold on Home is opened. */
	import SystemsWatcherRow from './SystemsWatcherRow.svelte';
	import HomeRow from '#lib/components/app/home/HomeRow.svelte';
	import ModelActivityChart from '#lib/components/app/home/ModelActivityChart.svelte';
	import ModelConfigDialog from '#lib/components/app/home/ModelConfigDialog.svelte';
	import ActionButton from '#lib/components/app/misc/ActionButton.svelte';
	import { ROUTES } from '#lib/constants/index.ts';
	import type { HomeSnapshot } from '#lib/services/home.service.ts';
	import { getServerConfig, type PartAction, type PartName, type ServerConfig, setServerConfig, systemsAct, type SystemsState } from '#lib/services/systems.service.ts';
	import { modelActivity } from '#lib/stores/model-activity.svelte.ts';
	import { modelsInstalled } from '#lib/stores/models-installed.svelte.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import { runningHint } from '#lib/utils/home-summary.ts';
	import { FAILING_REASON, modelHealthOf, modelStatus } from '#lib/utils/model-health.ts';
	import { modelSubtitle, runningModelName } from '#lib/utils/models-installed.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { resolve } from '$app/paths';
	import ArrowsOutSimpleIcon from 'phosphor-svelte/lib/ArrowsOutSimpleIcon';
	import CpuIcon from 'phosphor-svelte/lib/CpuIcon';
	import CubeIcon from 'phosphor-svelte/lib/CubeIcon';
	import DatabaseIcon from 'phosphor-svelte/lib/DatabaseIcon';
	import FolderOpenIcon from 'phosphor-svelte/lib/FolderOpenIcon';
	import GlobeIcon from 'phosphor-svelte/lib/GlobeIcon';
	import PulseIcon from 'phosphor-svelte/lib/PulseIcon';
	import ShieldCheckIcon from 'phosphor-svelte/lib/ShieldCheckIcon';

	interface Props {
		systems: SystemsState | null;
		approvals: HomeSnapshot['approvals'] | undefined;
		/** reload Home's data after an action */
		onrefresh: () => Promise<void>;
	}

	let { approvals, onrefresh, systems }: Props = $props();

	/** the words on a button while its action runs */
	const BUSY: Record<string, string> = { open: 'Opening...', 'open-docker': 'Opening...', reset: 'Resetting...', restart: 'Restarting...', start: 'Starting...', stop: 'Stopping...' };

	let note = $state('');
	let working = $state<string | null>(null);
	let serverConfig = $state<ServerConfig | null>(null);
	let configOpen = $state(false);

	$effect(() => {
		if (!modelsInstalled.loaded) void modelsInstalled.refresh();
	});

	$effect(() => {
		if (systems?.desktop && !serverConfig) void getServerConfig().then((c) => (serverConfig = c));
	});

	async function openConfigure() {
		serverConfig = await getServerConfig();

		if (serverConfig) configOpen = true;
		else note = 'Could not read the settings: quit and reopen the desktop app.';
	}

	async function saveConfig(values: Record<string, string>, restart: boolean) {
		const error = await setServerConfig(values);

		if (error) return void (note = error);

		serverConfig = await getServerConfig();
		configOpen = false;
		note = restart ? 'Saved. Restarting the model...' : 'Saved. It applies the next time the model starts.';

		if (restart) await control('model', 'restart', 'Restart the chat model');
	}

	async function control(name: PartName | 'docker' | 'logs', action: PartAction | 'open', label: string) {
		working = `${name}:${action}`;
		note = `${label}...`;
		const error = await systemsAct(name, action);

		note = error ?? `${label}: done.`;
		working = null;
		await onrefresh();
	}
</script>

<div data-testid="home-systems">


			<div class="relative mb-2 rounded-xl border border-border p-3" data-testid="glance-live">
				<ModelActivityChart />

				<a aria-label="Open the model activity page" class="absolute right-2 bottom-2 grid size-11 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground lg:size-8" data-testid="activity-expand" href={resolve(ROUTES.SYSTEMS_ACTIVITY)} title="Open the full page"><ArrowsOutSimpleIcon size={16} /></a>
			</div>

			{#snippet partButtons(name: PartName, actions: string[])}
				{#each actions as a (a)}
					{@const label = { open: 'Open', 'open-docker': 'Open Docker', reset: 'Reset', restart: 'Restart', start: 'Start', stop: 'Stop' }[a] ?? a}
					{@const key = a === 'open-docker' ? 'docker' : name}
					<ActionButton
						busy={working === `${key}:${a}`}
						busyLabel={BUSY[a] ?? `${label}...`}
						disabled={working !== null}
						onclick={() => control(key, a as PartAction, `${label} ${name === 'store' ? 'the chat store' : name === 'model' ? 'the chat model' : name === 'traces' ? 'Phoenix' : name === 'search' ? 'web search' : 'the sandbox'}`)}
						variant={a === 'stop' ? 'ghost' : 'secondary'}
						verb={label}
					/>
				{/each}
			{/snippet}

			<div class="flex min-w-0 flex-col">
				<HomeRow icon={CpuIcon} status={!systems ? { text: 'Not reachable', tone: 'quiet' } : modelStatus(systems.model, modelActivity.busy, runningHint(systems.model.since))} subtitle={systems && modelHealthOf(systems.model) === 'failing' ? FAILING_REASON : serverConfig ? modelSubtitle(runningModelName(modelsInstalled.data), Number(serverConfig.config.CONTEXT), serverConfig.config.CACHE_TYPE) : `${runningModelName(modelsInstalled.data)} on llama-server :8123. It also serves this page.`} testid="model-row" title="Chat model" wrap={systems ? modelHealthOf(systems.model) === 'failing' : false}>
					{#snippet actions()}
						{@render partButtons('model', systems?.model.actions ?? [])}

						{#if systems?.desktop}<ActionButton onclick={() => openConfigure()} variant="ghost" verb="Configure" />{/if}

						<ActionButton data-testid="change-model" onclick={() => void goto(resolve(ROUTES.MODELS))} variant="ghost" verb="Change model" />
					{/snippet}

				</HomeRow>

				<HomeRow icon={DatabaseIcon} status={!systems ? { text: 'Not reachable', tone: 'quiet' } : systems.store.running ? { hint: runningHint(systems.store.since), text: 'Running', tone: 'good' } : { text: 'Stopped', tone: 'bad' }} subtitle="Chats, settings, tasks and jobs (:8124)" title="Chat store">
					{#snippet actions()}{@render partButtons('store', systems?.store.actions ?? [])}{/snippet}
				</HomeRow>

				<SystemsWatcherRow />

				<HomeRow icon={CubeIcon} status={!systems ? { text: 'Not reachable', tone: 'quiet' } : systems.sandbox.running ? { hint: runningHint(systems.sandbox.since), text: 'Running', tone: 'good' } : { text: systems.sandbox.detail ?? 'Stopped', tone: systems.sandbox.detail === 'exited' ? 'bad' : 'quiet' }} subtitle="Where I run commands and the hidden browser" title="Sandbox machine">
					{#snippet actions()}{@render partButtons('sandbox', systems?.sandbox.actions ?? [])}{/snippet}
				</HomeRow>

				<HomeRow icon={PulseIcon} link={systems?.traces.running && systems.traces.url ? { onclick: () => void control('traces', 'open', 'Open Phoenix'), text: systems.traces.url } : undefined} status={!systems ? { text: 'Not reachable', tone: 'quiet' } : systems.traces.running ? { hint: runningHint(systems.traces.since), text: 'Running', tone: 'good' } : { text: systems.traces.detail ?? 'Stopped', tone: systems.traces.detail === 'exited' ? 'bad' : 'quiet' }} subtitle="See what the app and your jobs did" testid="traces-row" title="Traces (Phoenix)">
					{#snippet actions()}{@render partButtons('traces', systems?.traces.actions ?? [])}{/snippet}
				</HomeRow>

				<HomeRow icon={GlobeIcon} status={!systems ? { text: 'Not reachable', tone: 'quiet' } : systems.search.running ? { hint: runningHint(systems.search.since), text: 'Running', tone: 'good' } : { text: systems.search.detail ?? 'Stopped', tone: systems.search.detail === 'exited' ? 'bad' : 'quiet' }} subtitle="Lets the model search the web without a key or an account" testid="search-row" title="Web search (SearXNG)">
					{#snippet actions()}{@render partButtons('search', systems?.search.actions ?? [])}{/snippet}
				</HomeRow>

				<HomeRow icon={ShieldCheckIcon} status={approvals === 'ready' ? { text: 'Ready', tone: 'good' } : { text: approvals === 'needs-desktop' ? 'Needs the desktop app' : approvals === 'not-set-up' ? 'Not set up' : 'Unknown' }} subtitle="Your signature on scheduled jobs" title="Approvals" />

				<HomeRow icon={FolderOpenIcon} onopen={() => sidePanel.show('logs')} subtitle="What the store, the model and the control panel write, read here" title="Logs" />
			</div>

			{#if systems?.controlsMissing}
				<p class="mt-2 rounded-lg bg-muted p-3 text-body-sm" data-testid="controls-missing">The desktop app was opened before these controls existed. Quit it (Cmd+Q) and open it again to start, stop, restart and configure from here. Until then: the Services menu, or <code>./run.sh</code>.</p>
			{:else if systems && !systems.desktop}
				<p class="pt-2 text-caption text-muted-foreground">Starting, stopping and configuring the model and the store works in the desktop app.</p>
			{/if}
		</div>

{#if note}<p class="mt-2 text-caption text-muted-foreground" data-testid="home-note">{note}</p>{/if}

<ModelConfigDialog bind:open={configOpen} config={serverConfig} onsave={saveConfig} />
