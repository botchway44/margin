<script lang="ts">
	/**
	 * Browser sign-ins: the sites signed in to in Margin's Browser tab, one row per site, a Sign out on each row and "Sign out of everything"
	 * at the top. Only the desktop app has this browser, so the web version says where to find it. The data code is utils/browser-logins.ts
	 * and `window.desktop.browser.run('logins' | 'signout' | 'signout-all')`; no cookie name or value ever reaches this page.
	 */
	import DialogConfirmation from '#lib/components/app/dialogs/DialogConfirmation.svelte';
	import HomeRow from '#lib/components/app/home/HomeRow.svelte';
	import ActionButton from '#lib/components/app/misc/ActionButton.svelte';
	import Loadable from '#lib/components/app/misc/Loadable.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import SignedInAccess from '#lib/components/app/signins/SignedInAccess.svelte';
	import {
		type BrowserLoginSite,
		GOOGLE_NOTE,
		isGoogleSite,
		loginLine,
		parseLogins	} from '#lib/utils/browser-logins.ts';
	import GlobeIcon from 'phosphor-svelte/lib/GlobeIcon';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';

	const browser = typeof window !== 'undefined' ? window.desktop?.browser : undefined;

	let rows = $state<BrowserLoginSite[]>([]);
	let loaded = $state(false);
	let loadError = $state('');
	let busy = $state(false);
	let confirmSite = $state<string | null>(null);
	let confirmAll = $state(false);

	async function load() {
		if (!browser) return;

		try {
			const reply = await browser.run('logins');

			if (reply.ok !== true)
				throw new Error(
					typeof reply.error === 'string' ? reply.error : 'The browser did not answer.'
				);

			rows = parseLogins(reply);
			loadError = '';
		} catch (error) {
			loadError = error instanceof Error ? error.message : 'The browser did not answer.';
		}
		loaded = true;
	}

	async function act(action: string, args: Record<string, unknown>, done: string) {
		if (!browser || busy) return;

		busy = true;
		try {
			const reply = await browser.run(action, args);

			if (reply.ok === true) toast.success(done);
			else toast.error(typeof reply.error === 'string' ? reply.error : 'Could not sign out.');
		} catch {
			toast.error('Could not sign out.');
		}
		busy = false;
		await load();
	}

	onMount(load);
</script>

<div
	class="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pb-12 pt-(--page-top) md:px-8 md:pt-8"
	data-testid="signins-page"
>
	<div class="flex flex-wrap items-center justify-between gap-3">
		<h1 class="font-serif text-display font-normal tracking-tight">Browser sign-ins</h1>

		{#if browser && rows.length > 0}
			<ActionButton
				{busy}
				class="min-h-11 lg:min-h-9"
				data-testid="signout-all"
				disabled={busy}
				label="Sign out of everything"
				onclick={() => (confirmAll = true)}
				variant="secondary"
				verb="Sign out"
			/>
		{/if}
	</div>

	{#if !browser}
		<p class="text-body-sm text-muted-foreground" data-testid="signins-desktop-only">
			Open the Margin app to see this.
		</p>
	{:else}
		<SignedInAccess />

		<p class="text-body-sm text-muted-foreground">
			Pages you signed in to in Margin's Browser tab. Jobs marked signed-in can use these.
		</p>

		<Loadable
			back={false}
			onretry={load}
			state={{ count: rows.length, failed: loadError !== '', loaded }}
			testid="signins"
			what="the signed-in sites"
		>
			{#snippet skeleton()}
				<SkeletonRows
					count={3}
					gapClass="gap-0"
					rowClass="h-[4.25rem] rounded-none border-b border-border"
				/>
			{/snippet}

			{#snippet empty()}
				<p class="text-body-sm text-muted-foreground" data-testid="signins-empty">
					No sites yet. Sign in to a site in the Browser tab and it will show here.
				</p>
			{/snippet}

			<div class="flex w-full flex-col" data-testid="signins-list">
				{#each rows as row (row.site)}
					<HomeRow
						icon={GlobeIcon}
						subtitle={loginLine(row, Date.now(), false)}
						testid="browser-login"
						title={row.site}
					>
						{#snippet actions()}
							<ActionButton
								{busy}
								class="min-h-11 lg:min-h-9"
								data-testid="row-signout"
								disabled={busy}
								onclick={() => (confirmSite = row.site)}
								variant="outline"
								verb="Sign out"
							/>
						{/snippet}
					</HomeRow>

					{#if isGoogleSite(row.site)}
						<p
							class="border-b border-border pb-3 pl-12 text-caption text-muted-foreground"
							data-testid="signins-full-login"
						>
							{row.site} is {GOOGLE_NOTE}.
						</p>
					{/if}
				{/each}
			</div>
		</Loadable>
	{/if}
</div>

<DialogConfirmation
	confirmText="Sign out"
	description="Margin's browser forgets this login. Jobs marked signed-in can no longer use it until you sign in again."
	onCancel={() => (confirmSite = null)}
	onConfirm={() => {
		const site = confirmSite;

		confirmSite = null;

		if (site) void act('signout', { site }, `Signed out of ${site}.`);
	}}
	open={confirmSite !== null}
	title={`Sign out of ${confirmSite ?? ''}?`}
	variant="destructive"
/>

<DialogConfirmation
	confirmText="Sign out of everything"
	description="Every site Margin's browser is signed in to is forgotten, Google included."
	onCancel={() => (confirmAll = false)}
	onConfirm={() => {
		confirmAll = false;
		void act('signout-all', {}, 'Signed out of everything.');
	}}
	open={confirmAll}
	title="Sign out of everything?"
	variant="destructive"
/>
