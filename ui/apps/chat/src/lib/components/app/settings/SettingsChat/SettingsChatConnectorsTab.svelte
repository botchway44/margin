<script lang="ts">
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import {
		connectGoogle,
		disconnectGoogle,
		getGoogleClient,
		listGoogleAccounts,
		removeGoogleClient,
		uploadGoogleClient
	} from '#lib/services/google.service.ts';
	import {
		connectBlocker,
		connectedWhen,
		PERMISSIONS,
		scopeWords,
		type GoogleAccountRow,
		type GoogleClientInfo,
		type GooglePermission
	} from '#lib/utils/google-tool.ts';
	import GoogleLogoIcon from 'phosphor-svelte/lib/GoogleLogoIcon';
	import TrashIcon from 'phosphor-svelte/lib/TrashIcon';
	import UploadSimpleIcon from 'phosphor-svelte/lib/UploadSimpleIcon';
	import { onMount } from 'svelte';
	import { fade } from 'svelte/transition';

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
	let signingIn = $state(false);
	let replacing = $state(false);
	let dragging = $state(false);
	let confirmRemove = $state(false);
	let confirmDisconnect = $state<string | null>(null);
	let ticked = $state<GooglePermission[]>([]);

	const blocker = $derived(connectBlocker({ busy: signingIn, client, desktop, ticked }));
	const showUpload = $derived(client !== null && (!client.configured || replacing));

	async function load() {
		try {
			[client, accounts] = await Promise.all([getGoogleClient(), listGoogleAccounts()]);
			loadError = '';
		} catch (error) {
			loadError = error instanceof Error ? error.message : String(error);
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
			say(error instanceof Error ? error.message : String(error), true);
		} finally {
			busy = false;
		}
	}

	async function takeFile(file: File | undefined) {
		if (!file) return;

		if (file.size > 20 * 1024) return say('That file is too big to be a Google client file.', true);

		await act(async () => {
			await uploadGoogleClient(await file.text());
			replacing = false;
		}, 'Saved. You can connect an account now.');
	}

	function toggle(id: GooglePermission) {
		ticked = ticked.includes(id) ? ticked.filter((p) => p !== id) : [...ticked, id];
	}

	async function connect(permissions: GooglePermission[], hint?: string) {
		signingIn = true;
		say('Finish signing in with Google in your browser.');
		try {
			const result = await connectGoogle(permissions, hint);

			say(result.ok ? `Connected ${result.account?.email ?? 'the account'}.` : (result.error ?? 'Not connected.'), !result.ok);
			await load();
		} finally {
			signingIn = false;
		}
	}

	const permissionsOf = (row: GoogleAccountRow) => PERMISSIONS.filter((p) => row.scopes.includes(p.id)).map((p) => p.id);
</script>

<div in:fade={{ duration: 150 }} class={inset ? 'space-y-4 px-4 py-3' : 'space-y-4'}>
	<div>
		<h3 class="text-heading">Connectors</h3>

		<p class="text-body-sm text-muted-foreground">Let the assistant read your Gmail and Calendar. Read-only.</p>
	</div>

	{#if loadError}
		<p class="text-body-sm text-destructive">Cannot reach the chat store: {loadError}</p>
	{:else if client === null}
		<p class="text-body-sm text-muted-foreground">Loading...</p>
	{:else}
		<div class="space-y-3 rounded-lg border p-3">
			<div class="flex items-center gap-2">
				<GoogleLogoIcon class="size-4" />

				<span class="text-body-sm font-medium">Google</span>
			</div>

			{#if !desktop}
				<p class="text-body-sm text-muted-foreground">Open Margin (the desktop app) to connect.</p>
			{:else if showUpload}
				<label
					class="flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed p-4 text-center {dragging ? 'border-primary bg-muted' : 'border-border'}"
					data-testid="google-client-drop"
					ondragleave={() => (dragging = false)}
					ondragover={(event) => {
						event.preventDefault();
						dragging = true;
					}}
					ondrop={(event) => {
						event.preventDefault();
						dragging = false;
						takeFile(event.dataTransfer?.files?.[0]);
					}}
				>
					<UploadSimpleIcon class="size-5" />

					<span class="text-body-sm">Drop your Google client file here, or choose it</span>

					<input
						accept=".json,application/json"
						class="sr-only"
						disabled={busy}
						onchange={(event) => {
							takeFile(event.currentTarget.files?.[0]);
							event.currentTarget.value = '';
						}}
						type="file"
					/>
				</label>

				<p class="text-caption text-muted-foreground">The file stays on this Mac. Margin has no Google client of its own.</p>

				<ol class="list-decimal space-y-1 pl-5 text-caption text-muted-foreground">
					{#each STEPS as step (step)}
						<li>{step}</li>
					{/each}
				</ol>

				{#if replacing}
					<Button variant="outline" onclick={() => (replacing = false)}>Cancel</Button>
				{/if}
			{:else}
				<div class="flex flex-wrap items-center justify-between gap-2">
					<span class="text-body-sm">Configured: {client.projectId || `client ...${client.clientIdTail}`}</span>

					<div class="flex gap-2">
						<Button variant="outline" disabled={busy} onclick={() => (replacing = true)}>Replace</Button>

						{#if confirmRemove}
							<Button
								variant="destructive"
								disabled={busy}
								onclick={() => {
									confirmRemove = false;
									act(removeGoogleClient, 'Removed. Connected accounts will need the file again.');
								}}
							>
								Yes, remove it
							</Button>

							<Button variant="outline" onclick={() => (confirmRemove = false)}>Cancel</Button>
						{:else}
							<Button variant="outline" disabled={busy} onclick={() => (confirmRemove = true)}>Remove</Button>
						{/if}
					</div>
				</div>

				<div class="space-y-2 border-t pt-3">
					<p class="text-body-sm">Allow the assistant to:</p>

					{#each PERMISSIONS as permission (permission.id)}
						<label class="flex items-center gap-2 text-body-sm">
							<input
								checked={ticked.includes(permission.id)}
								data-testid="google-permission-{permission.id}"
								onchange={() => toggle(permission.id)}
								type="checkbox"
							/>

							{permission.label}: {permission.note.toLowerCase()}
						</label>
					{/each}

					<div class="flex flex-wrap items-center gap-3">
						<Button data-testid="google-connect" disabled={blocker !== '' || busy} onclick={() => connect(ticked)}>
							{accounts.length ? 'Connect another account' : 'Connect'}
						</Button>

						{#if blocker}
							<span class="text-caption text-muted-foreground">{blocker}</span>
						{/if}
					</div>
				</div>
			{/if}
		</div>

		{#if message}
			<p class="text-body-sm {messageIsError ? 'text-destructive' : 'text-muted-foreground'}">{message}</p>
		{/if}

		{#if accounts.length === 0}
			<p class="text-body-sm text-muted-foreground">No Google account connected yet.</p>
		{/if}

		{#each accounts as account (account.email)}
			<div class="space-y-2 rounded-lg border p-3 {account.needsReconnect ? 'border-amber-500' : 'border-border'}" data-testid="google-account">
				<div class="flex flex-wrap items-baseline justify-between gap-2">
					<span class="text-body-sm font-medium">{account.email}</span>

					<span class="text-caption {account.needsReconnect ? 'text-amber-600' : 'text-muted-foreground'}">
						{account.needsReconnect ? 'needs reconnecting' : `Connected ${connectedWhen(account.connectedAt)}`}
					</span>
				</div>

				<p class="text-caption text-muted-foreground">Can: {scopeWords(account.scopes)}</p>

				<div class="flex flex-wrap gap-2">
					{#if account.needsReconnect && desktop}
						<Button disabled={signingIn || busy} onclick={() => connect(permissionsOf(account), account.email)}>Reconnect</Button>
					{/if}

					{#if confirmDisconnect === account.email}
						<Button
							variant="destructive"
							disabled={busy}
							onclick={() => {
								confirmDisconnect = null;
								act(() => disconnectGoogle(account.email), 'Disconnected.');
							}}
						>
							<TrashIcon class="size-4" />

							Yes, disconnect
						</Button>

						<Button variant="outline" onclick={() => (confirmDisconnect = null)}>Cancel</Button>
					{:else}
						<Button variant="outline" disabled={busy} onclick={() => (confirmDisconnect = account.email)}>Disconnect</Button>
					{/if}
				</div>
			</div>
		{/each}
	{/if}
</div>
