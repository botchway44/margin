<script lang="ts">
	/**
	 * The Access tab of Edit task: what the task may use when it runs. One row per connector the chat store offers (GET /api/connectors),
	 * so a new connector appears here with no change to this file: a switch for one with no accounts, a checkbox per account for one
	 * with accounts (each with the connector's own description line). A connector that is not set up says how to set it up instead of
	 * showing controls. Nothing here names a connector.
	 */
	import { Checkbox } from '@ggml-org/llama-ui/ui/checkbox';
	import { Switch } from '@ggml-org/llama-ui/ui/switch';
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import { ROUTES } from '#lib/constants/index.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { resolve } from '$app/paths';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { grantOf, setAccount, setConnector, switchedOffIds, type ConnectorInfo, type Grant } from '#lib/utils/connectors.ts';

	let {
		access = $bindable(),
		connectors,
		loaded,
		error,
		onretry
	}: { access: Grant[]; connectors: ConnectorInfo[]; loaded: boolean; error: string; onretry: () => void } = $props();

	/** The app page a connector's "Set up" button opens. Only pages listed here can be opened: the store names one, it never supplies an address. */
	const setupPage = (route: string) => (route === '/runtime' ? resolve(ROUTES.RUNTIME) : null);

	const off = $derived(switchedOffIds(access, connectors));
	const labelOf = (id: string) => connectors.find((c) => c.id === id)?.label ?? id;
	/** The accounts to show: the store's list plus any the task already holds that are not in it (a disconnected one stays visible). */
	const accountsOf = (connector: ConnectorInfo) => [
		...connector.accounts,
		...(grantOf(access, connector.id)?.accounts ?? []).filter((id) => !connector.accounts.some((a) => a.id === id)).map((id) => ({ description: 'No longer connected', id, label: id, note: '', ok: false }))
	];
	/** What switches this one off right now, in words (empty when nothing does). */
	const switchedBy = (connector: ConnectorInfo) => connectors.filter((c) => grantOf(access, c.id) && c.excludes.some((e) => e.id === connector.id)).map((c) => c.label);
</script>

<div class="flex flex-col gap-1" data-testid="access-tab">
	<p class="mb-3 text-body-sm text-muted-foreground">Choose what this task may use each time it runs. It can use nothing else.</p>

	{#if !loaded}
		<div class="flex flex-col gap-4" data-testid="access-loading">
			{#each [0, 1, 2] as row (row)}
				<div class="flex flex-col gap-2"><SkeletonBlock class="h-4 w-1/3" /><SkeletonBlock class="h-3 w-2/3" /></div>
			{/each}
		</div>
	{:else if error && connectors.length === 0}
		<div class="flex flex-col items-start gap-2" data-testid="access-error" role="alert">
			<p class="text-body-sm text-destructive">The list of what a task can use did not load: {error}</p>

			<button class="min-h-11 text-body-sm underline underline-offset-2 md:min-h-0" data-testid="access-retry" onclick={onretry} type="button">Try again</button>
		</div>
	{:else}
		{#each connectors as connector (connector.id)}
			{@const blocked = switchedBy(connector)}

			<section class="flex flex-col gap-2 border-b border-border/40 py-4 first:pt-0 last:border-b-0" data-connector={connector.id} data-testid="access-connector">
				{#if connector.hasAccounts}
					<div class="min-w-0">
						<h3 class="text-body-sm font-medium" data-testid="access-label">{connector.label}</h3>

						<p class="text-caption text-muted-foreground">{connector.description}</p>
					</div>

					{#if connector.setupNeeded && accountsOf(connector).length === 0}
						<p class="text-body-sm text-muted-foreground" data-testid="access-setup">{connector.setupNeeded}</p>

						{#if setupPage(connector.setupRoute)}<div><Button data-testid="access-setup-link" onclick={() => goto(setupPage(connector.setupRoute) ?? '')} size="sm" variant="outline">Set up</Button></div>{/if}
					{:else}
						{#each accountsOf(connector) as account (account.id)}
							<label class="flex min-h-11 items-start gap-3 text-body-sm">
								<Checkbox
									checked={grantOf(access, connector.id)?.accounts?.includes(account.id) ?? false}
									class="mt-1"
									data-testid="access-account"
									onCheckedChange={(on) => (access = setAccount(access, connector.id, account.id, on === true))}
								/>

								<span class="min-w-0">
									<span class="block break-all">{account.label}</span>

									<span class="block text-caption {account.ok ? 'text-muted-foreground' : 'text-destructive'}">{account.ok ? account.description : account.note || account.description}</span>
								</span>
							</label>
						{/each}
					{/if}
				{:else}
					<label class="flex min-h-11 items-start justify-between gap-4 text-body-sm">
						<span class="min-w-0">
							<span class="block font-medium" data-testid="access-label">{connector.label}</span>

							<span class="block text-caption text-muted-foreground">{connector.description}</span>

							{#if connector.setupNeeded}<span class="block text-caption text-muted-foreground" data-testid="access-setup">{connector.setupNeeded}</span>{/if}
						</span>

						<Switch
							checked={grantOf(access, connector.id) !== undefined}
							data-testid="access-toggle"
							disabled={Boolean(connector.setupNeeded) && grantOf(access, connector.id) === undefined}
							onCheckedChange={(on) => (access = setConnector(access, connector.id, on))}
						/>
					</label>

					{#if connector.setupNeeded && setupPage(connector.setupRoute)}
						<div><Button data-testid="access-setup-link" onclick={() => goto(setupPage(connector.setupRoute) ?? '')} size="sm" variant="outline">Set up</Button></div>
					{/if}
				{/if}

				{#if grantOf(access, connector.id) && connector.excludes.length}
					<p class="text-caption text-muted-foreground" data-testid="access-excludes">While this is on, the task has no {connector.excludes.map((e) => labelOf(e.id)).join(', ')}.</p>
				{/if}

				{#if blocked.length && off.has(connector.id)}
					<p class="text-caption text-muted-foreground" data-testid="access-switched-off">Switched off while {blocked.join(', ')} is on.</p>
				{/if}
			</section>
		{/each}
	{/if}
</div>
