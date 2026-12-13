<script lang="ts">
	/**
	 * "Connect a Google account" (or "Reconnect <email>"): pick the permissions, press Connect (Continue when reconnecting), then wait here
	 * while the person signs in in their browser. While waiting it shows the real sign-in address (from the desktop app), Open it again, Copy link
	 * and Cancel; a failure shows its reason with Try again. Closing the dialog while waiting cancels the sign-in.
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import * as Dialog from '@ggml-org/llama-ui/ui/dialog';
	import ActionButton from '#lib/components/app/misc/ActionButton.svelte';
	import { cancelGoogleSignIn, connectGoogle, openGoogleSignIn, pendingGoogleSignIn } from '#lib/services/google.service.ts';
	import { describeError } from '#lib/services/store-error.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import { connectBlocker, DEFAULT_PERMISSIONS, type GoogleClientInfo, type GooglePermission, PERMISSIONS, signInFailure } from '#lib/utils/google-tool.ts';
	import CopyIcon from 'phosphor-svelte/lib/CopyIcon';
	import SpinnerIcon from 'phosphor-svelte/lib/SpinnerIcon';
	import { untrack } from 'svelte';

	interface Props {
		open: boolean;
		client: GoogleClientInfo | null;
		desktop: boolean;
		/** Reconnecting one account: its current services come ticked (plus `add`, one more), Google is told which account. It shows the same tick list first: the person may add or drop a service. */
		reconnect?: { email: string; permissions: GooglePermission[]; add?: GooglePermission } | null;
		onconnected: (email: string) => void;
	}

	let { client, desktop, onconnected, open = $bindable(false), reconnect = null }: Props = $props();

	let phase = $state<'form' | 'waiting' | 'failed'>('form');
	let ticked = $state<GooglePermission[]>([]);
	let url = $state<string | null>(null);
	let failure = $state<{ headline: string; detail: string } | null>(null);
	let copied = $state(false);
	let cancelled = false;
	let running: Promise<unknown> = Promise.resolve();

	const blocker = $derived(connectBlocker({ busy: false, client, desktop, ticked }));

	$effect(() => {
		if (!open) return;

		untrack(() => {
			phase = 'form';
			failure = null;
			url = null;
			copied = false;
			// a new account starts with the five reading services ticked ("Sheets: edit" changes your files, so it starts unticked); a reconnect with what the account allows now, plus the one the person was sent here to add
			ticked = reconnect ? PERMISSIONS.map((p) => p.id).filter((id) => reconnect.permissions.includes(id) || id === reconnect.add) : [...DEFAULT_PERMISSIONS];
		});
	});

	// the live browser page sits over the window: it steps aside while this is open
	$effect(() => {
		if (!open) return;

		untrack(() => sidePanel.cover());

		return () => untrack(() => sidePanel.uncover());
	});

	// while waiting, ask the desktop app once a second for the address (the first answer comes at once)
	$effect(() => {
		if (phase !== 'waiting') return;

		let stopped = false;

		const poll = async () => {
			const next = await pendingGoogleSignIn().catch(() => null);

			if (!stopped && next) url = next;
		};

		void poll();
		const timer = setInterval(poll, 1000);

		return () => {
			stopped = true;
			clearInterval(timer);
		};
	});

	function toggle(id: GooglePermission) {
		ticked = ticked.includes(id) ? ticked.filter((p) => p !== id) : [...ticked, id];
	}

	async function start() {
		cancelled = false;
		failure = null;
		url = null;
		copied = false;
		phase = 'waiting';
		const attempt = connectGoogle(ticked, reconnect?.email).catch((error) => (({ account: undefined, error: describeError(error), ok: false })));

		running = attempt;
		const result = await attempt;

		if (cancelled) return;

		if (result.ok) {
			open = false;
			onconnected(result.account?.email ?? 'the account');

			return;
		}

		failure = signInFailure(result.error) ?? { detail: '', headline: 'Not connected' };
		phase = 'failed';
	}

	async function cancel() {
		cancelled = true;
		await cancelGoogleSignIn();
		await running.catch(() => {}); // the desktop app frees its sign-in lock when this settles
		phase = 'form';
		url = null;
	}

	async function copyLink() {
		if (!url) return;

		await navigator.clipboard.writeText(url);
		copied = true;
		setTimeout(() => (copied = false), 2000);
	}

	function onOpenChange(next: boolean) {
		if (!next && phase === 'waiting') void cancel();

		open = next;
	}
</script>

<Dialog.Root {onOpenChange} {open}>
	<Dialog.Content class="content-start gap-0 p-0 md:w-[calc(100vw-4rem)]! md:max-w-xl!" data-testid="google-connect-dialog">
		<Dialog.Header class="border-b border-border/40 p-5 [&>button]:top-3! [&>button]:right-3!">
			<Dialog.Title class="text-title">{phase === 'form' ? (reconnect ? `Reconnect ${reconnect.email}` : 'Connect a Google account') : 'Sign in with Google'}</Dialog.Title>

			<Dialog.Description class="text-body-sm text-muted-foreground">
				{phase === 'form' ? (reconnect ? `Ticked: what ${reconnect.email} allows now. Tick more to add them.` : 'Untick anything you do not want to share. Sheets: edit is off until you tick it.') : (reconnect?.email ?? 'Margin opens your browser for this.')}
			</Dialog.Description>
		</Dialog.Header>

		{#if phase === 'form'}
			<div class="space-y-3 p-5">
				{#each PERMISSIONS as permission (permission.id)}
					<label class="flex items-center gap-3 text-body-sm max-lg:min-h-11">
						<input checked={ticked.includes(permission.id)} data-testid="google-permission-{permission.id}" onchange={() => toggle(permission.id)} type="checkbox" />

						<span class="font-medium">{permission.label}</span>

						<span class="text-muted-foreground">{permission.note}</span>
					</label>
				{/each}

				<p class="text-caption text-muted-foreground">Google only lets addresses listed as Test users sign in while the app is in Testing mode.</p>
			</div>

			<div class="flex flex-wrap items-center justify-end gap-3 border-t border-border/40 p-4">
				{#if blocker}<span class="mr-auto text-caption text-muted-foreground" data-testid="google-blocker">{blocker}</span>{/if}

				<Button class="max-lg:min-h-11" onclick={() => (open = false)} variant="ghost">Close</Button>

				<Button class="max-lg:min-h-11" data-testid="google-connect" disabled={blocker !== ''} onclick={start}>{reconnect ? 'Continue' : 'Connect'}</Button>
			</div>
		{:else if phase === 'waiting'}
			<div class="space-y-4 p-5" data-testid="google-waiting">
				<p class="flex items-center gap-2 text-body-sm font-medium"><SpinnerIcon class="size-4 animate-spin" />Waiting for you to finish in your browser</p>

				<div class="flex flex-wrap gap-2">
					<Button data-testid="google-open-again" disabled={!url} onclick={() => url && openGoogleSignIn(url)} variant="secondary">Open the sign-in page again</Button>

					<Button data-testid="google-copy-link" disabled={!url} onclick={copyLink} variant="outline"><CopyIcon class="size-4" />{copied ? 'Copied' : 'Copy link'}</Button>
				</div>

				<p class="text-caption text-muted-foreground">In the browser, choose the account you want to add. Google will say you can close the tab, then come back here.</p>
			</div>

			<div class="flex justify-end border-t border-border/40 p-4">
				<Button data-testid="google-cancel" onclick={cancel} variant="ghost">Cancel</Button>
			</div>
		{:else}
			<div class="space-y-1 p-5" data-testid="google-failed">
				<p class="text-body-sm font-medium text-destructive">{failure?.headline}</p>

				{#if failure?.detail}<p class="text-caption break-words text-muted-foreground">{failure.detail}</p>{/if}
			</div>

			<div class="flex justify-end gap-3 border-t border-border/40 p-4">
				<Button class="max-lg:min-h-11" onclick={() => (open = false)} variant="ghost">Close</Button>

				<ActionButton data-testid="google-try-again" onclick={start} size="default" verb="Try again" />
			</div>
		{/if}
	</Dialog.Content>
</Dialog.Root>
