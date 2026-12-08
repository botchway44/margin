<script lang="ts">
	import HomeRow from '#lib/components/app/home/HomeRow.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import DialogConfirmation from '#lib/components/app/dialogs/DialogConfirmation.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import * as DropdownMenu from '@ggml-org/llama-ui/ui/dropdown-menu';
	import { loginLine, parseLogins, type BrowserLoginSite } from '#lib/utils/browser-logins.ts';
	import DotsThreeIcon from 'phosphor-svelte/lib/DotsThreeIcon';
	import GlobeIcon from 'phosphor-svelte/lib/GlobeIcon';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';

	const browser = typeof window !== 'undefined' ? window.desktop?.browser : undefined;

	let rows = $state<BrowserLoginSite[]>([]);
	let loaded = $state(false);
	let busy = $state(false);
	let confirmSite = $state<string | null>(null);
	let confirmAll = $state(false);

	async function load() {
		if (!browser) return;
		try {
			rows = parseLogins(await browser.run('logins'));
		} catch {
			rows = [];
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

{#if browser}
	<section data-testid="browser-logins">
		<div class="flex items-start justify-between gap-3 pb-1">
			<div class="min-w-0">
				<h4 class="text-body-sm font-medium text-foreground">Signed in through Margin's browser</h4>

				<p class="text-caption text-muted-foreground">Pages you signed in to in Margin's Browser tab. Jobs marked signed-in can use these.</p>
			</div>

			{#if rows.length > 0}
				<Button data-testid="signout-all" disabled={busy} onclick={() => (confirmAll = true)} size="sm" variant="secondary">Sign out of everything</Button>
			{/if}
		</div>

		{#if !loaded}
			<SkeletonRows count={2} gapClass="gap-0" rowClass="h-[4.25rem] rounded-none" />
		{:else if rows.length === 0}
			<p class="text-body-sm text-muted-foreground" data-testid="browser-logins-empty">Nothing. Sign in to a site in the Browser tab and it appears here.</p>
		{/if}

		{#each rows as row (row.site)}
			<HomeRow icon={GlobeIcon} subtitle={loginLine(row)} testid="browser-login" title={row.site}>
				{#snippet actions()}
					<DropdownMenu.Root>
						<DropdownMenu.Trigger aria-label={`More for ${row.site}`} class="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground" data-testid="row-menu">
							<DotsThreeIcon size={20} weight="bold" />
						</DropdownMenu.Trigger>

						<DropdownMenu.Content align="end" class="min-w-36">
							<DropdownMenu.Item class="text-destructive" onclick={() => (confirmSite = row.site)}>Sign out</DropdownMenu.Item>
						</DropdownMenu.Content>
					</DropdownMenu.Root>
				{/snippet}
			</HomeRow>
		{/each}
	</section>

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
{/if}
