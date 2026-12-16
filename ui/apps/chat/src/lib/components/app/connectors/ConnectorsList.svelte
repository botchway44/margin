<script lang="ts">
	/**
	 * Connectors: what the assistant can call as tools, listed as SERVICES: one row for Google (its accounts are on its own page) and one per MCP
	 * server, "Needs attention" first (only when something does). Every row opens the service's own page; the status says how it is and the one
	 * button it asks for sits under the row. Browser sign-ins are not
	 * connectors and are not here. Mirrors the Scheduled page: a full-screen route, rows with dividers, nothing opens inside the list.
	 */
	import { afterMenu, openConnector, performAction } from './connector-action.ts';
	import ConnectorDialogs from './ConnectorDialogs.svelte';
	import { rowStatus } from './status-shape.ts';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import * as DropdownMenu from '@ggml-org/llama-ui/ui/dropdown-menu';
	import CountBadge from '#lib/components/app/badges/CountBadge.svelte';
	import HomeRow from '#lib/components/app/home/HomeRow.svelte';
	import ActionButton from '#lib/components/app/misc/ActionButton.svelte';
	import Loadable from '#lib/components/app/misc/Loadable.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { connectorEntries as store } from '#lib/stores/connector-entries.svelte.ts';
	import { uiStore } from '#lib/stores/index.ts';
	import { actionFor, type ConnectorEntry, filterEntries, groupEntries, type KindFilter, statusView } from '#lib/utils/connector-entries.ts';
	import { SAVED_LINE } from '#lib/utils/connector-text.ts';
	import ChalkboardIcon from 'phosphor-svelte/lib/ChalkboardIcon';
	import DotsThreeIcon from 'phosphor-svelte/lib/DotsThreeIcon';
	import GoogleLogoIcon from 'phosphor-svelte/lib/GoogleLogoIcon';
	import MagnifyingGlassIcon from 'phosphor-svelte/lib/MagnifyingGlassIcon';
	import PlugIcon from 'phosphor-svelte/lib/PlugIcon';
	import PlusIcon from 'phosphor-svelte/lib/PlusIcon';
	import { onDestroy, onMount } from 'svelte';

	const desktop = typeof window !== 'undefined' && Boolean(window.desktop?.google);

	let query = $state('');
	let kind = $state<KindFilter>('all');

	onMount(() => store.start());
	onDestroy(() => store.stop());

	const entries = $derived(store.entries);
	const hasGoogle = $derived(entries.some((e) => e.kind === 'google'));
	const hasMcp = $derived(entries.some((e) => e.kind === 'mcp'));
	const filters = $derived<{ id: KindFilter; label: string }[]>(hasGoogle && hasMcp ? [{ id: 'all', label: 'All' }, { id: 'google', label: 'Google' }, { id: 'mcp', label: 'MCP servers' }] : []);
	const shown = $derived(filterEntries(entries, query, filters.length ? kind : 'all'));
	const groups = $derived(groupEntries(shown, store.health));
	const iconOf = (entry: ConnectorEntry) => (entry.kind === 'mcp' ? PlugIcon : entry.kind === 'board' ? ChalkboardIcon : GoogleLogoIcon);
	const viewOf = (entry: ConnectorEntry) => statusView(store.healthOfEntry(entry), { failed: store.healthState === 'failed', loaded: store.healthState === 'ready' });
</script>

{#snippet row(entry: ConnectorEntry)}
	{@const health = store.healthOfEntry(entry)}
	{@const action = actionFor(entry.kind, health?.status)}

	<HomeRow data={{ 'data-connector': entry.id, 'data-status': health?.status ?? 'unknown' }} icon={iconOf(entry)} onopen={() => openConnector(entry)} status={rowStatus(viewOf(entry))} subtitle={entry.line} testid="connector-row" title={entry.title}>
		{#snippet trailing()}
			<DropdownMenu.Root>
				<DropdownMenu.Trigger aria-label="Actions for {entry.title}" class="flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground" data-testid="connector-menu">
					<DotsThreeIcon size={20} weight="bold" />
				</DropdownMenu.Trigger>

				<DropdownMenu.Content align="end" class="min-w-40">
					<DropdownMenu.Item data-testid="menu-open" onclick={() => openConnector(entry)}>Open</DropdownMenu.Item>

					{#if entry.kind === 'google'}
						{#if desktop && store.configured}<DropdownMenu.Item data-testid="menu-add-account" onclick={() => afterMenu(() => store.startConnect())}>{entry.accounts.length ? 'Add another account' : 'Connect an account'}</DropdownMenu.Item>{/if}

					{:else if entry.kind === 'mcp' && entry.serverId}
						{@const serverId = entry.serverId}

						<DropdownMenu.Item data-testid="menu-toggle" disabled={store.busy} onclick={() => afterMenu(() => void store.setServerOn(serverId, !entry.enabled))}>{entry.enabled ? 'Turn off' : 'Turn on'}</DropdownMenu.Item>

						<DropdownMenu.Item class="text-destructive" data-testid="menu-remove" onclick={() => afterMenu(() => (store.confirm = { id: serverId, kind: 'remove-server', name: entry.title }))}>Remove</DropdownMenu.Item>
					{/if}
				</DropdownMenu.Content>
			</DropdownMenu.Root>
		{/snippet}

		{#snippet below()}
			{#if action}
				<div class="pb-2">
					<ActionButton data-testid="connector-action" disabled={store.busy} onclick={() => performAction(entry, action)} variant="secondary" verb={action} />
				</div>
			{/if}
		{/snippet}
	</HomeRow>
{/snippet}

<div class="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pb-12 pt-(--page-top) md:px-8 md:pt-8" data-testid="connectors-page">
	<div class="flex items-center justify-between gap-3">
		<h1 class="font-serif text-display font-normal tracking-tight">Connectors</h1>

		{#if store.loaded && store.loadError === ''}
			<DropdownMenu.Root>
				<DropdownMenu.Trigger class="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md bg-primary px-3 text-body-sm font-medium text-primary-foreground hover:bg-primary/90 max-lg:min-h-11" data-testid="connectors-add">
					<PlusIcon size={14} weight="bold" />Add
				</DropdownMenu.Trigger>

				<DropdownMenu.Content align="end" class="min-w-56">
					{#if desktop}
						<DropdownMenu.Item data-testid="add-google" disabled={!store.configured} onclick={() => afterMenu(() => store.startConnect())}>Connect a Google account</DropdownMenu.Item>

						{#if !store.configured}
							<DropdownMenu.Item data-testid="add-client-file" onclick={() => afterMenu(() => store.pickFile())}>Upload the Google client file</DropdownMenu.Item>
						{/if}
					{/if}

					<DropdownMenu.Item data-testid="add-mcp" onclick={() => afterMenu(() => uiStore.openMcpServers())}>Add an MCP server</DropdownMenu.Item>
				</DropdownMenu.Content>
			</DropdownMenu.Root>
		{/if}
	</div>

	<p class="-mt-3 text-body-sm text-muted-foreground">Services the assistant can use as tools: Google and the tool servers you add. Open one to see its accounts and what it can do.</p>

	<Loadable back={false} onretry={() => store.refresh(true)} state={{ count: store.gateCount, failed: store.loadError !== '', loaded: store.loaded }} testid="connectors" what="the connectors">
		{#snippet skeleton()}<SkeletonRows count={3} gapClass="gap-0" rowClass="h-[4.6rem] rounded-none border-b border-border" />{/snippet}

		{#snippet empty()}
			<p class="text-body-sm text-muted-foreground" data-testid="connectors-empty">No connectors yet. Use Add to connect a Google account or a tool server.</p>
		{/snippet}

		{#if !desktop}
			<p class="text-body-sm text-muted-foreground">Open Margin (the desktop app) to connect a Google account.</p>
		{/if}

		<div class="flex flex-col gap-3">
			<label class="flex items-center gap-2 rounded-lg bg-muted px-3 py-2 max-lg:min-h-11">
				<MagnifyingGlassIcon class="text-muted-foreground" size={16} />

				<input bind:value={query} aria-label="Search connectors" class="min-w-0 flex-1 border-0 bg-transparent p-0 text-body-sm shadow-none ring-0 outline-none focus:ring-0" data-testid="connectors-search" placeholder="Search connectors" />
			</label>

			{#if filters.length}
				<div aria-label="Show" class="flex flex-wrap gap-2" data-testid="connectors-filter" role="group">
					{#each filters as f (f.id)}
						<Button aria-pressed={kind === f.id} class="max-lg:min-h-11" data-testid="filter-{f.id}" onclick={() => (kind = f.id)} size="sm" variant={kind === f.id ? 'default' : 'outline'}>{f.label}</Button>
					{/each}
				</div>
			{/if}
		</div>

		{#if store.message}
			<p class="text-body-sm {store.messageIsError ? 'text-destructive' : 'text-muted-foreground'}" data-testid="connectors-message">{store.message}</p>
		{/if}

		{#if shown.length === 0}
			<p class="text-body-sm text-muted-foreground" data-testid="connectors-nomatch">Nothing matches "{query}".</p>
		{/if}

		{#if groups.attention.length}
			<section data-testid="section-attention">
				<h2 class="flex items-center gap-2 pb-1 text-body-sm font-medium text-muted-foreground">Needs attention <CountBadge count={groups.attention.length} data-testid="count-attention" label="{groups.attention.length} need attention" /></h2>

				<div class="flex w-full flex-col">{#each groups.attention as entry (entry.id)}{@render row(entry)}{/each}</div>
			</section>
		{/if}

		{#if groups.rest.length}
			<section data-testid="section-active">
				<h2 class="flex items-center gap-2 pb-1 text-body-sm font-medium text-muted-foreground">Your connectors <CountBadge count={groups.rest.length} data-testid="count-active" tone="quiet" /></h2>

				<div class="flex w-full flex-col" data-testid="connectors-list">{#each groups.rest as entry (entry.id)}{@render row(entry)}{/each}</div>
			</section>
		{/if}

		<p class="text-caption text-muted-foreground">{SAVED_LINE}</p>
	</Loadable>
</div>

<ConnectorDialogs />
