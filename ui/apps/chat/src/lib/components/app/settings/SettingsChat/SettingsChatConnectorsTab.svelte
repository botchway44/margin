<script lang="ts">
	import SettingsChatBrowserLogins from './SettingsChatBrowserLogins.svelte';
	import SettingsChatGoogleConnectDialog from './SettingsChatGoogleConnectDialog.svelte';
	import * as Dialog from '@ggml-org/llama-ui/ui/dialog';
	import * as DropdownMenu from '@ggml-org/llama-ui/ui/dropdown-menu';
	import { Input } from '@ggml-org/llama-ui/ui/input';
	import DialogConfirmation from '#lib/components/app/dialogs/DialogConfirmation.svelte';
	import HomeRow from '#lib/components/app/home/HomeRow.svelte';
	import ActionButton from '#lib/components/app/misc/ActionButton.svelte';
	import Loadable from '#lib/components/app/misc/Loadable.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { disconnectGoogle, getGoogleClient, listGoogleAccounts, removeGoogleClient, uploadGoogleClient } from '#lib/services/google.service.ts';
	import { describeError } from '#lib/services/store-error.ts';
	import { toolsStore } from '#lib/stores/index.ts';
	import {
		accountLine,
		type GoogleAccountRow,
		type GoogleClientInfo,
		type GooglePermission,
		matchesFilter,
		PERMISSIONS	} from '#lib/utils/google-tool.ts';
	import DotsThreeIcon from 'phosphor-svelte/lib/DotsThreeIcon';
	import GoogleLogoIcon from 'phosphor-svelte/lib/GoogleLogoIcon';
	import KeyIcon from 'phosphor-svelte/lib/KeyIcon';
	import MagnifyingGlassIcon from 'phosphor-svelte/lib/MagnifyingGlassIcon';
	import PlusIcon from 'phosphor-svelte/lib/PlusIcon';
	import { onMount } from 'svelte';
	import { fade } from 'svelte/transition';
	import { toast } from 'svelte-sonner';

	interface Props {
		/** Drawn inside the phone's settings sheet. */
		inset?: boolean;
	}

	let { inset = false }: Props = $props();

	const desktop = typeof window !== 'undefined' && Boolean(window.desktop?.google);
	const STEPS = [
		'Create a project at console.cloud.google.com',
		'Enable the Gmail API and the Google Calendar API',
		'OAuth consent screen: External, add yourself as a test user',
		"Create an OAuth client of type 'Desktop app'",
		'Download JSON, then upload that file here'
	];

	let client = $state<GoogleClientInfo | null>(null);
	let accounts = $state<GoogleAccountRow[]>([]);
	let loadError = $state('');
	let message = $state('');
	let messageIsError = $state(false);
	let busy = $state(false);
	let query = $state('');
	let stepsOpen = $state(false);
	let connectOpen = $state(false);
	let reconnect = $state<{ email: string; permissions: GooglePermission[] } | null>(null);
	let confirmRemove = $state(false);
	let confirmDisconnect = $state<string | null>(null);
	let fileInput = $state<HTMLInputElement | null>(null);

	const configured = $derived(client?.configured === true);
	const clientName = $derived(client ? client.projectId || `client ...${client.clientIdTail}` : '');
	const permissionsOf = (row: GoogleAccountRow) => PERMISSIONS.filter((p) => row.scopes.includes(p.id)).map((p) => p.id);
	const visible = (row: GoogleAccountRow) => matchesFilter(`${row.email} ${accountLine(row)}`, query);
	const expired = $derived(accounts.filter((a) => a.needsReconnect && visible(a)));
	const active = $derived(accounts.filter((a) => !a.needsReconnect && visible(a)));
	const clientShown = $derived(client !== null && matchesFilter(`Google client file ${configured ? clientName : 'not uploaded'}`, query));
	const attentionCount = $derived(expired.length + (clientShown && !configured && desktop ? 1 : 0));
	const activeCount = $derived(active.length + (clientShown && configured ? 1 : 0));

	async function load() {
		loadError = '';

		try {
			[client, accounts] = await Promise.all([getGoogleClient(), listGoogleAccounts()]);
			loadError = '';
			void toolsStore.refreshGoogleAccounts(); // the model is offered the Google tools as soon as an account exists
		} catch (error) {
			loadError = describeError(error);
		}
	}

	onMount(load);

	function say(text: string, isError = false) {
		message = text;
		messageIsError = isError;
	}

	async function act(work: () => Promise<unknown>, done: string) {
		busy = true;
		try {
			await work();
			say(done);
			await load();
		} catch (error) {
			say(describeError(error), true);
		} finally {
			busy = false;
		}
	}

	async function takeFile(file: File | undefined) {
		if (!file) return;

		if (file.size > 20 * 1024) return say('That file is too big to be a Google client file.', true);

		await act(async () => uploadGoogleClient(await file.text()), 'Saved. You can connect an account now.');
	}

	function startConnect(row?: GoogleAccountRow) {
		reconnect = row ? { email: row.email, permissions: permissionsOf(row) } : null;
		connectOpen = true;
	}

	function connected(email: string) {
		say(`Connected ${email}.`);
		toast.success(`Connected ${email}`);
		void load();
	}
</script>

{#snippet menu(label: string)}
	<DropdownMenu.Trigger aria-label={label} class="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground" data-testid="row-menu">
		<DotsThreeIcon size={20} weight="bold" />
	</DropdownMenu.Trigger>
{/snippet}

<div in:fade={{ duration: 150 }} class={inset ? 'space-y-5 px-4 py-3' : 'space-y-5'} data-testid="connectors-tab">
	<div class="flex items-start justify-between gap-3">
		<div class="min-w-0">
			<h3 class="text-heading">Connectors</h3>

			<p class="text-body-sm text-muted-foreground">Let the assistant read your Gmail and Calendar. Read-only.</p>
		</div>

		{#if desktop && client}
			<DropdownMenu.Root>
				<DropdownMenu.Trigger class="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md bg-primary px-3 text-body-sm font-medium text-primary-foreground hover:bg-primary/90" data-testid="connectors-add">
					<PlusIcon size={14} weight="bold" />Add
				</DropdownMenu.Trigger>

				<DropdownMenu.Content align="end" class="min-w-52">
					<DropdownMenu.Item disabled={!configured} onclick={() => startConnect()}>Connect a Google account</DropdownMenu.Item>

					{#if !configured}
						<DropdownMenu.Item onclick={() => fileInput?.click()}>Upload the Google client file</DropdownMenu.Item>
					{/if}
				</DropdownMenu.Content>
			</DropdownMenu.Root>
		{/if}
	</div>

	<Loadable back={false} onretry={load} state={{ count: client ? 1 : 0, failed: loadError !== '', loaded: client !== null }} testid="connectors" what="the connectors">
		{#snippet skeleton()}<SkeletonRows count={3} rowClass="h-16 rounded-xl" />{/snippet}

		{#if !desktop}
			<p class="text-body-sm text-muted-foreground">Open Margin (the desktop app) to connect.</p>
		{/if}

		<div class="relative">
			<MagnifyingGlassIcon class="pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 text-muted-foreground" />

			<Input bind:value={query} aria-label="Filter connectors" class="pl-9" data-testid="connectors-filter" placeholder="Filter connectors" />
		</div>

		{#if message}
			<p class="text-body-sm {messageIsError ? 'text-destructive' : 'text-muted-foreground'}" data-testid="connectors-message">{message}</p>
		{/if}

		{#if attentionCount > 0}
			<section data-testid="section-attention">
				<h4 class="pb-1 text-body-sm font-medium text-muted-foreground">Needs attention</h4>

				{#each expired as account (account.email)}
					<HomeRow icon={GoogleLogoIcon} status={{ text: 'Sign-in expired', tone: 'attention' }} subtitle={accountLine(account)} testid="google-account" title={account.email}>
						{#snippet actions()}
							{#if desktop}<ActionButton disabled={busy} onclick={() => startConnect(account)} variant="secondary" verb="Reconnect" />{/if}

							<DropdownMenu.Root>
								{@render menu(`More for ${account.email}`)}

								<DropdownMenu.Content align="end" class="min-w-36">
									{#if desktop}<DropdownMenu.Item onclick={() => startConnect(account)}>Reconnect</DropdownMenu.Item>{/if}

									<DropdownMenu.Item class="text-destructive" onclick={() => (confirmDisconnect = account.email)}>Disconnect</DropdownMenu.Item>
								</DropdownMenu.Content>
							</DropdownMenu.Root>
						{/snippet}
					</HomeRow>
				{/each}

				{#if clientShown && !configured && desktop}
					<HomeRow icon={KeyIcon} status={{ text: 'Not uploaded', tone: 'attention' }} subtitle="Google client file" testid="google-client-row" title="Google client file">
						{#snippet actions()}
							<ActionButton onclick={() => (stepsOpen = true)} variant="ghost" verb="How to get it" />

							<ActionButton disabled={busy} onclick={() => fileInput?.click()} variant="secondary" verb="Upload" />
						{/snippet}
					</HomeRow>
				{/if}
			</section>
		{/if}

		{#if activeCount > 0}
			<section data-testid="section-active">
				<h4 class="pb-1 text-body-sm font-medium text-muted-foreground">Active</h4>

				{#each active as account (account.email)}
					<HomeRow icon={GoogleLogoIcon} subtitle={accountLine(account)} testid="google-account" title={account.email}>
						{#snippet actions()}
							<DropdownMenu.Root>
								{@render menu(`More for ${account.email}`)}

								<DropdownMenu.Content align="end" class="min-w-36">
									{#if desktop}<DropdownMenu.Item onclick={() => startConnect(account)}>Reconnect</DropdownMenu.Item>{/if}

									<DropdownMenu.Item class="text-destructive" onclick={() => (confirmDisconnect = account.email)}>Disconnect</DropdownMenu.Item>
								</DropdownMenu.Content>
							</DropdownMenu.Root>
						{/snippet}
					</HomeRow>
				{/each}

				{#if clientShown && configured}
					<HomeRow icon={KeyIcon} subtitle="Google client file · stays on this Mac" testid="google-client-row" title={clientName}>
						{#snippet actions()}
							<DropdownMenu.Root>
								{@render menu('More for the Google client file')}

								<DropdownMenu.Content align="end" class="min-w-36">
									<DropdownMenu.Item disabled={!desktop} onclick={() => fileInput?.click()}>Replace file</DropdownMenu.Item>

									<DropdownMenu.Item class="text-destructive" onclick={() => (confirmRemove = true)}>Remove file</DropdownMenu.Item>
								</DropdownMenu.Content>
							</DropdownMenu.Root>
						{/snippet}
					</HomeRow>
				{/if}

				{#if configured && accounts.length === 0 && query === ''}
					<p class="py-2 text-body-sm text-muted-foreground">No Google account connected yet.</p>
				{/if}
			</section>
		{/if}

		{#if attentionCount + activeCount === 0 && query !== ''}
			<p class="text-body-sm text-muted-foreground">Nothing matches "{query}".</p>
		{/if}
	</Loadable>

	<SettingsChatBrowserLogins />
</div>

<Dialog.Root bind:open={stepsOpen}>
	<Dialog.Content data-testid="google-client-steps">
		<Dialog.Header>
			<Dialog.Title>How to get the Google client file</Dialog.Title>
		</Dialog.Header>

		<ol class="list-decimal space-y-1 pl-5 text-body-sm text-muted-foreground">
			{#each STEPS as step (step)}
				<li>{step}</li>
			{/each}
		</ol>
	</Dialog.Content>
</Dialog.Root>

<input
	bind:this={fileInput}
	accept=".json,application/json"
	class="sr-only"
	data-testid="google-client-file"
	onchange={(event) => {
		takeFile(event.currentTarget.files?.[0]);
		event.currentTarget.value = '';
	}}
	tabindex="-1"
	type="file"
/>

<SettingsChatGoogleConnectDialog bind:open={connectOpen} {client} {desktop} onconnected={connected} {reconnect} />

<DialogConfirmation
	confirmText="Disconnect"
	description="The assistant will no longer read this account. You can connect it again later."
	onCancel={() => (confirmDisconnect = null)}
	onConfirm={() => {
		const email = confirmDisconnect;

		confirmDisconnect = null;

		if (email) act(() => disconnectGoogle(email), 'Disconnected.');
	}}
	open={confirmDisconnect !== null}
	title={`Disconnect ${confirmDisconnect ?? ''}?`}
	variant="destructive"
/>

<DialogConfirmation
	confirmText="Remove file"
	description="Connected accounts will need the file again to sign in."
	onCancel={() => (confirmRemove = false)}
	onConfirm={() => {
		confirmRemove = false;
		act(removeGoogleClient, 'Removed. Connected accounts will need the file again.');
	}}
	open={confirmRemove}
	title="Remove the Google client file?"
	variant="destructive"
/>
