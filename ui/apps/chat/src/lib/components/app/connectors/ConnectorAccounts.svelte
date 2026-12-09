<script lang="ts">
	/**
	 * "Connected accounts" on a service's own page (Google): one row per account (email, what it may read, how long ago, its state in words AND a
	 * shape), the one button the state asks for (Reconnect, only when the sign-in expired), a "..." menu (Reconnect, Disconnect with a confirm),
	 * and "Add another account" under the list. Nothing opens inside the list; the confirm is the shared dialog. With no account yet it says so and
	 * offers Connect, or the way to get the client file first.
	 */
	import { afterMenu } from './connector-action.ts';
	import { rowStatus } from './status-shape.ts';
	import * as DropdownMenu from '@ggml-org/llama-ui/ui/dropdown-menu';
	import CountBadge from '#lib/components/app/badges/CountBadge.svelte';
	import HomeRow from '#lib/components/app/home/HomeRow.svelte';
	import ActionButton from '#lib/components/app/misc/ActionButton.svelte';
	import { connectorEntries as store } from '#lib/stores/connector-entries.svelte.ts';
	import { accountHealth, actionFor, type ConnectorEntry, statusView } from '#lib/utils/connector-entries.ts';
	import { connectedAgo, scopeWords } from '#lib/utils/google-tool.ts';
	import DotsThreeIcon from 'phosphor-svelte/lib/DotsThreeIcon';
	import UserIcon from 'phosphor-svelte/lib/UserIcon';

	let { entry }: { entry: ConnectorEntry } = $props();

	const desktop = typeof window !== 'undefined' && Boolean(window.desktop?.google);
	const viewOf = (email: string) => statusView(accountHealth(email, store.health), { failed: store.healthState === 'failed', loaded: store.healthState === 'ready' });
</script>

<section data-testid="accounts-block">
	<h2 class="mb-1 flex items-center gap-2 text-title">Connected accounts <CountBadge count={entry.accounts.length} data-testid="accounts-count" tone="quiet" /></h2>

	{#if entry.accounts.length === 0}
		<p class="text-body-sm text-muted-foreground" data-testid="accounts-empty">{store.configured ? 'No account is connected yet. Connect one and the assistant can read it.' : 'No account is connected yet. Google needs a client file from your own Google Cloud project first.'}</p>
	{:else}
		<div class="flex flex-col" data-testid="accounts-list">
			{#each entry.accounts as account (account.email)}
				{@const health = accountHealth(account.email, store.health)}
				{@const action = actionFor('google', health?.status)}

				<HomeRow data={{ 'data-account': account.email, 'data-status': health?.status ?? 'unknown' }} icon={UserIcon} status={rowStatus(viewOf(account.email))} subtitle="{scopeWords(account.scopes)} · connected {connectedAgo(account.connectedAt)}" testid="account-row" title={account.email}>
					{#snippet actions()}
						{#if action === 'Reconnect' && desktop}<ActionButton data-testid="account-reconnect" disabled={store.busy} onclick={() => store.startConnect(account)} variant="secondary" verb="Reconnect" />{/if}

						<DropdownMenu.Root>
							<DropdownMenu.Trigger aria-label="Actions for {account.email}" class="flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground" data-testid="account-menu">
								<DotsThreeIcon size={20} weight="bold" />
							</DropdownMenu.Trigger>

							<DropdownMenu.Content align="end" class="min-w-40">
								{#if desktop}<DropdownMenu.Item data-testid="menu-reconnect" onclick={() => afterMenu(() => store.startConnect(account))}>Reconnect</DropdownMenu.Item>{/if}

								<DropdownMenu.Item class="text-destructive" data-testid="menu-disconnect" onclick={() => afterMenu(() => (store.confirm = { id: account.email, kind: 'disconnect' }))}>Disconnect</DropdownMenu.Item>
							</DropdownMenu.Content>
						</DropdownMenu.Root>
					{/snippet}
				</HomeRow>
			{/each}
		</div>
	{/if}

	{#if desktop && store.configured}
		<div class="mt-3"><ActionButton data-testid="account-add" disabled={store.busy} label={entry.accounts.length ? 'Add another account' : 'Connect an account'} onclick={() => store.startConnect()} variant={entry.accounts.length ? 'outline' : 'secondary'} verb={entry.accounts.length ? 'Add another account' : 'Connect'} /></div>
	{/if}
</section>
