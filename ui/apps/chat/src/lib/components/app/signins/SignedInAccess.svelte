<script lang="ts">
	/**
	 * Whether the assistant may use the signed-in browser: the same three settings as a connector's tools (Blocked, Needs approval, Always allow),
	 * kept by the chat store under one source id and shared with the approval card in a chat. One setting for the whole signed-in browser, never per
	 * site (the card's "Always allow (all sites)" saves exactly this). A scheduled job still needs the browser in its own Access tab: this setting is
	 * a ceiling and never gives a job anything.
	 */
	import SettingMenu from '#lib/components/app/connectors/SettingMenu.svelte';
	import Loadable from '#lib/components/app/misc/Loadable.svelte';
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import { getPermissions, putPermissions } from '#lib/services/connector-permissions.service.ts';
	import { describeError } from '#lib/services/store-error.ts';
	import { connectorPermissions } from '#lib/stores/connector-permissions.svelte.ts';
	import type { PermissionSetting } from '#lib/utils/connector-permissions.ts';
	import { SIGNED_IN_SOURCE } from '#lib/utils/signed-in-access.ts';
	import { onMount } from 'svelte';

	const LINES: Partial<Record<PermissionSetting, string>> = {
		allow: 'Uses your sign-ins without asking.',
		blocked: 'Refused, in chats and in jobs.'
	};

	let setting = $state<PermissionSetting | null>(null);
	let loaded = $state(false);
	let error = $state('');
	let saving = $state(false);
	let note = $state('');
	let noteIsError = $state(false);

	async function load(): Promise<void> {
		try {
			const detail = await getPermissions(SIGNED_IN_SOURCE);

			setting = detail.damaged ? 'blocked' : detail.groups.changes.setting;
			error = '';
		} catch (failure) {
			error = describeError(failure);
		} finally {
			loaded = true;
		}
	}

	async function save(next: PermissionSetting): Promise<void> {
		saving = true;

		try {
			const detail = await putPermissions(SIGNED_IN_SOURCE, { groups: { changes: next } });

			setting = detail.groups.changes.setting;
			note = 'Saved.';
			noteIsError = false;
			void connectorPermissions.refresh();
		} catch (failure) {
			note = describeError(failure);
			noteIsError = true;
		} finally {
			saving = false;
		}
	}

	onMount(() => void load());
</script>

<section class="flex flex-col gap-2 border-b border-border pb-4" data-testid="signedin-access">
	<Loadable onretry={load} state={{ count: setting === null ? 0 : 1, failed: error !== '' && setting === null, loaded }} testid="signedin-access" what="the signed-in browser setting">
		{#snippet skeleton()}
			<SkeletonBlock class="h-12 w-full" />
		{/snippet}

		<div class="flex flex-wrap items-center justify-between gap-3">
			<div class="min-w-0">
				<h2 class="text-body-sm font-medium">Assistant access</h2>

				<p class="text-caption text-muted-foreground" data-testid="signedin-access-line">Whether the assistant may use these sign-ins. Applies to every site.</p>
			</div>

			<div class="max-md:w-full">
				<SettingMenu disabled={saving} full={true} lines={LINES} onchange={(next) => void save(next)} testid="signedin-access-setting" value={setting} what="The assistant's use of the signed-in browser" />
			</div>
		</div>

		{#if note}
			<p class="text-caption {noteIsError ? 'text-destructive' : 'text-muted-foreground'}" data-testid="signedin-access-note" role={noteIsError ? 'alert' : 'status'}>{note}</p>
		{/if}
	</Loadable>
</section>
