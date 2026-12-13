<script lang="ts">
	/**
	 * Under a Google tool error that ends with `[reconnect: <email> <service>]` (or `[reconnect: <email>]` for an expired sign-in): one line
	 * ("ana@example.com did not allow Drive.") and one button that opens the sign-in dialog on its tick list, with that service ticked. The person
	 * still sees and confirms the list: a scope never changes silently. After the sign-in the card says "Reconnected. Ask again." It does NOT
	 * run the tool again: the person asks. Shown through the generic result-action slot (ToolResultAction), never named by the tool block.
	 */
	import ActionButton from '#lib/components/app/misc/ActionButton.svelte';
	import { connectorEntries as store } from '#lib/stores/connector-entries.svelte.ts';
	import { permissionLabel, reconnectFromResult } from '#lib/utils/google-tool.ts';

	let { result }: { result: string | undefined } = $props();

	const wanted = $derived(reconnectFromResult(result));
	const hasBridge = typeof window !== 'undefined' && Boolean(window.desktop?.google);

	let clickedAt = $state<number | null>(null); // store.connectedCount when this card opened the dialog
	let stillMissing = $state(false);
	let note = $state('');

	const service = $derived(wanted?.service ? permissionLabel(wanted.service) : null);
	const done = $derived(clickedAt !== null && store.connectedCount > clickedAt && store.connectedEmail === wanted?.email);

	// after the sign-in, check what the person really allowed on Google's own page (they can untick a service there)
	$effect(() => {
		if (!done || !wanted) return;

		const { email, service: asked } = wanted;

		void store.load().then(() => {
			const row = store.accounts.find((a) => a.email === email);

			stillMissing = Boolean(asked && row && !row.scopes.includes(asked));
		});
	});

	async function reconnect() {
		if (!wanted) return;

		note = '';

		if (store.accounts.length === 0) await store.load();

		const row = store.accounts.find((a) => a.email === wanted.email);

		if (!row) {
			note = `${wanted.email} is not connected any more. Connect it again in Connectors.`;

			return;
		}

		clickedAt = store.connectedCount;
		store.startConnect(row, wanted.service ? { add: wanted.service } : undefined);
	}
</script>

{#if wanted}
	<div class="my-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-border bg-card p-4" data-testid="reconnect-card" data-state={done ? (stillMissing ? 'partial' : 'done') : 'ask'}>
		{#if done}
			<p class="min-w-0 text-body-sm" data-testid="reconnect-done">
				{stillMissing ? `Reconnected, but ${service ?? 'that permission'} is still off for ${wanted.email}. Reconnect again and keep it ticked on Google's page.` : 'Reconnected. Ask again.'}
			</p>
		{:else}
			<p class="min-w-0 break-words text-body-sm" data-testid="reconnect-text">{service ? `${wanted.email} did not allow ${service}.` : `${wanted.email} needs to sign in again.`}</p>

			{#if hasBridge}
				<ActionButton data-testid="reconnect-button" onclick={reconnect} variant="secondary" verb="Reconnect" label={service ? `Reconnect with ${service}` : 'Reconnect'} />
			{:else}
				<p class="text-caption text-muted-foreground" data-testid="reconnect-desktop-only">Reconnect it in Margin's desktop app.</p>
			{/if}
		{/if}

		{#if note}<p class="basis-full text-caption text-destructive" data-testid="reconnect-note">{note}</p>{/if}
	</div>
{/if}
