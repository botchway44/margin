<script lang="ts">
	/**
	 * One SERVICE (Google, or an MCP server): what it does, its connected accounts (Google), its tools, where it sends data, and how to fix or remove it (Overview), and what the assistant may do with each
	 * tool (Permissions). Each tab is its own route, so Back always works; a tab with nothing behind it (Activity) is not shown. Mirrors the Scheduled
	 * task page: breadcrumb, title, status pill and its button at the right, two columns from 1024 wide (one below).
	 */
	import { afterMenu, overviewHref, performAction, permissionsHref } from './connector-action.ts';
	import ConnectorAccounts from './ConnectorAccounts.svelte';
	import ConnectorDialogs from './ConnectorDialogs.svelte';
	import ConnectorTools from './ConnectorTools.svelte';
	import PermissionsTab from './PermissionsTab.svelte';
	import { rowStatus } from './status-shape.ts';
	import * as DropdownMenu from '@ggml-org/llama-ui/ui/dropdown-menu';
	import * as Tabs from '@ggml-org/llama-ui/ui/tabs';
	import ActionButton from '#lib/components/app/misc/ActionButton.svelte';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import StatusActions from '#lib/components/app/misc/StatusActions.svelte';
	import { ROUTES } from '#lib/constants/index.ts';
	import { getSourceTools, getToolSource, type SourceTools } from '#lib/services/connectors.service.ts';
	import { describeError } from '#lib/services/store-error.ts';
	import { connectorEntries as store } from '#lib/stores/connector-entries.svelte.ts';
	import { actionFor, GOOGLE_ID, infoLines, safetyLines, statusView } from '#lib/utils/connector-entries.ts';
	import type { SourceInfo } from '#lib/utils/connector-parse.ts';
		import { createLoadGate } from '#lib/utils/load-gate.svelte.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { resolve } from '$app/paths';
	import DotsThreeIcon from 'phosphor-svelte/lib/DotsThreeIcon';
	import { onDestroy, onMount, untrack } from 'svelte';

	let { id, tab = 'overview' }: { id: string; tab?: 'overview' | 'permissions' } = $props();

	const desktop = typeof window !== 'undefined' && Boolean(window.desktop?.google);
	// an old address of one account (`google:<email>`) now means the Google service
	const entry = $derived(store.entries.find((e) => e.id === (id.startsWith('google:') ? GOOGLE_ID : id)));
	const health = $derived(entry ? store.healthOfEntry(entry) : undefined);
	const view = $derived(statusView(health, { failed: store.healthState === 'failed', loaded: store.healthState === 'ready' }));
	const action = $derived(entry ? actionFor(entry.kind, health?.status) : null);
	const clientName = $derived(store.client ? store.client.projectId || `client ...${store.client.clientIdTail}` : '');

	let source = $state<SourceInfo | null>(null);
	let sourceError = $state('');
	let tools = $state<SourceTools | null>(null);
	let toolsError = $state('');
	let askedFor = '';

	onMount(() => store.start());
	onDestroy(() => store.stop());

	async function loadSource(sourceId: string, withTools: boolean) {
		sourceError = '';
		toolsError = '';

		try {
			source = await getToolSource(sourceId);
		} catch (error) {
			sourceError = describeError(error);
		}

		if (!withTools) return;

		try {
			tools = await getSourceTools(sourceId);
		} catch (error) {
			toolsError = describeError(error);
		}
	}

	// the source and its tools are read once per connector (an MCP server is asked, which can take a few seconds)
	$effect(() => {
		const sourceId = entry?.sourceId;
		const kind = entry?.kind;
		const key = `${sourceId}|${kind}`;

		if (!sourceId || key === askedFor) return;

		askedFor = key;
		untrack(() => void loadSource(sourceId, tab === 'overview'));
	});

	const gate = createLoadGate(() => ({ count: entry ? 1 : 0, failed: store.loadError !== '', loaded: store.loaded }));
	const safety = $derived(entry ? safetyLines({ hasSecret: source?.hasSecret ?? false, host: source?.origin && entry.kind === 'mcp' ? source.origin : entry.host, kind: entry.kind, privateData: source?.privateData ?? true }) : []);
	const claimed = $derived(entry?.kind === 'mcp');
</script>

<div class="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 pb-12 pt-(--page-top) md:px-8 md:pt-8" data-testid="connector-detail">
	{#if gate.view === 'error'}
		<LoadError onretry={() => gate.retry(() => store.refresh(true))} testid="connector" what="this connector" />
	{:else if gate.view === 'loading'}
		<div class="flex flex-col gap-6" data-testid="connector-detail-loading">
			<SkeletonBlock class="h-5 w-48" />

			<SkeletonBlock class="h-10 w-2/3" />

			<div class="grid gap-8 lg:grid-cols-[minmax(0,3fr)_minmax(280px,2fr)]">
				<div class="flex flex-col gap-2">
					<SkeletonBlock class="h-6 w-24" />

					<SkeletonRows count={3} gapClass="gap-2" rowClass="h-11" />
				</div>

				<SkeletonBlock class="h-40 w-full" />
			</div>
		</div>
	{:else if !entry}
		<p class="text-body-sm text-muted-foreground" data-testid="connector-missing">This connector is gone. <a class="underline" href={resolve(ROUTES.CONNECTORS)}>Back to Connectors</a></p>
	{:else}
		<nav class="text-body-sm text-muted-foreground" data-testid="connector-breadcrumb">
			<a class="hover:text-foreground" href={resolve(ROUTES.CONNECTORS)}>Connectors</a>

			<span aria-hidden="true"> / </span>

			<span class="text-foreground">{entry.title}</span>
		</nav>

		<div class="flex flex-wrap items-start justify-between gap-3">
			<div class="min-w-0">
				<h1 class="font-serif text-display font-normal tracking-tight break-words" data-testid="connector-title">{entry.title}</h1>

				<p class="text-body-sm text-muted-foreground" data-testid="connector-line">{entry.line}</p>
			</div>

			<div class="flex items-start gap-2">
				<StatusActions status={rowStatus(view)}>
					{#snippet actions()}
						{#if action}
							<ActionButton data-testid="connector-action" disabled={store.busy} onclick={() => performAction(entry, action)} variant="secondary" verb={action} />
						{/if}
					{/snippet}
				</StatusActions>

				{#if entry.kind === 'mcp' && entry.serverId}
					{@const serverId = entry.serverId}

					<DropdownMenu.Root>
						<DropdownMenu.Trigger aria-label="More for {entry.title}" class="flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground" data-testid="connector-menu">
							<DotsThreeIcon size={20} weight="bold" />
						</DropdownMenu.Trigger>

						<DropdownMenu.Content align="end" class="min-w-40">
							<DropdownMenu.Item data-testid="menu-toggle" disabled={store.busy} onclick={() => afterMenu(() => void store.setServerOn(serverId, !entry.enabled))}>{entry.enabled ? 'Turn off' : 'Turn on'}</DropdownMenu.Item>

							<DropdownMenu.Item class="text-destructive" data-testid="menu-remove" onclick={() => afterMenu(() => (store.confirm = { id: serverId, kind: 'remove-server', name: entry.title }))}>Remove</DropdownMenu.Item>
						</DropdownMenu.Content>
					</DropdownMenu.Root>
				{/if}
			</div>
		</div>

		{#if store.message}
			<p class="text-body-sm {store.messageIsError ? 'text-destructive' : 'text-muted-foreground'}" data-testid="connectors-message">{store.message}</p>
		{/if}

		<Tabs.Root onValueChange={(next) => void goto(next === 'permissions' ? permissionsHref(entry.id) : overviewHref(entry.id))} value={tab}>
			<Tabs.List class="max-w-full overflow-x-auto max-lg:h-auto" data-testid="connector-tabs" variant="line">
				<Tabs.Trigger class="max-lg:min-h-11" data-testid="tab-overview" value="overview">Overview</Tabs.Trigger>

				<Tabs.Trigger class="max-lg:min-h-11" data-testid="tab-permissions" value="permissions">Permissions</Tabs.Trigger>
			</Tabs.List>
		</Tabs.Root>

		{#if tab === 'permissions'}
			<PermissionsTab id={entry.id} off={entry.kind === 'mcp' && !entry.enabled} />
		{:else}
		<div class="grid gap-8 lg:grid-cols-[minmax(0,3fr)_minmax(280px,2fr)]">
			<div class="flex min-w-0 flex-col gap-6">
				<section data-testid="what-it-does">
					<h2 class="mb-1 text-title">What it does</h2>

					{#if source}
						<p class="text-body-sm text-muted-foreground" data-testid="connector-description">{source.description}</p>
					{:else if sourceError}
						<p class="text-body-sm text-destructive">{sourceError}</p>
					{:else}
						<SkeletonBlock class="h-5 w-full" />
					{/if}

					{#if health?.message}
						<p class="mt-2 text-body-sm text-muted-foreground" data-testid="connector-health-message">{health.message}</p>
					{/if}
				</section>

				{#if entry.kind === 'google'}
					<ConnectorAccounts {entry} />
				{/if}

				<section data-testid="connector-tools-section">
					<h2 class="mb-2 text-title">Tools</h2>

					{#if tools}
						{#if tools.ok}
							<ConnectorTools {claimed} permissionsHref={permissionsHref(entry.id)} tools={tools.tools} />

							{#each tools.skipped as note (note)}
								<p class="mt-2 text-caption text-muted-foreground">{note}</p>
							{/each}
						{:else}
							<p class="text-body-sm text-muted-foreground" data-testid="tools-unavailable">{tools.reason || 'The tools could not be listed.'}</p>
						{/if}
					{:else if toolsError}
						<p class="text-body-sm text-destructive" data-testid="tools-error">{toolsError}</p>
					{:else}
						<div aria-busy="true" data-testid="tools-loading"><SkeletonRows count={3} rowClass="h-11" /></div>
					{/if}
				</section>
			</div>

			<div class="flex min-w-0 flex-col gap-6">
					<section class="rounded-2xl bg-muted/40 p-4" data-testid="info-box">
						<h2 class="mb-2 text-title">About</h2>

						<dl class="flex flex-col gap-3 text-body-sm">
							{#each infoLines(entry) as line (line.label)}
								<div data-testid="info-line">
									<dt class="text-caption text-muted-foreground">{line.label}</dt>

									<dd class="break-words">{line.text}</dd>
								</div>
							{/each}
						</dl>
					</section>

					<section class="rounded-2xl bg-muted/40 p-4" data-testid="safety-box">
						<h2 class="mb-2 text-title">Safety</h2>

						<dl class="flex flex-col gap-3 text-body-sm">
							{#each safety as line (line.label)}
								<div data-testid="safety-line">
									<dt class="text-caption text-muted-foreground">{line.label}</dt>

									<dd class="break-words">{line.text}</dd>
								</div>
							{/each}
						</dl>
					</section>

				{#if entry.kind === 'google' && store.client}
					<section data-testid="client-file-block">
						<h2 class="mb-1 text-title">Google client file</h2>

						{#if store.configured}
							<p class="text-body-sm text-muted-foreground" data-testid="client-file-name">{clientName} · stays on this Mac</p>

							<div class="mt-3 flex flex-wrap gap-2">
								<ActionButton data-testid="client-replace" disabled={store.busy || !desktop} label="Replace file" onclick={() => store.pickFile()} variant="outline" verb="Upload" />

								<ActionButton class="text-destructive" data-testid="client-remove" disabled={store.busy} label="Remove file" onclick={() => (store.confirm = { kind: 'remove-file' })} variant="outline" verb="Remove" />
							</div>
						{:else}
							<p class="text-body-sm text-muted-foreground" data-testid="client-file-missing">Not uploaded. Accounts need it to sign in.</p>

							<div class="mt-3 flex flex-wrap gap-2">
								<ActionButton data-testid="client-steps" onclick={() => (store.stepsOpen = true)} variant="ghost" verb="How to get it" />

								{#if desktop}<ActionButton data-testid="upload-client" disabled={store.busy} onclick={() => store.pickFile()} variant="secondary" verb="Upload" />{/if}
							</div>
						{/if}
					</section>
				{/if}

				{#if entry.kind === 'mcp' && entry.serverId}
					{@const serverId = entry.serverId}

					<section data-testid="remove-block">
						<h2 class="mb-1 text-title">Remove this connector</h2>

						<p class="text-body-sm text-muted-foreground">The assistant stops using it. Its saved address and key are deleted from this Mac. Nothing else changes.</p>

						<div class="mt-3"><ActionButton class="text-destructive" data-testid="remove-connector" disabled={store.busy} onclick={() => (store.confirm = { id: serverId, kind: 'remove-server', name: entry.title })} variant="outline" verb="Remove" /></div>
					</section>
				{/if}
			</div>
		</div>
		{/if}
	{/if}
</div>

<ConnectorDialogs onremoved={() => goto(resolve(ROUTES.CONNECTORS))} />
