<script lang="ts">
	/**
	 * Whether the assistant may use the signed-in browser, in two levels with the same three settings as a connector's tools (Blocked, Needs approval,
	 * Always allow): READING pages as you, and ACTING as you (opening, clicking, typing). Running code in a page is asked every time, whatever these
	 * say. Kept by the chat store under one source id and shared with the approval card in a chat; each level covers every site. A scheduled job
	 * still needs the browser in its own Access tab: these are ceilings and never give a job anything.
	 */
	import DamagedReset from '#lib/components/app/connectors/DamagedReset.svelte';
	import SettingMenu from '#lib/components/app/connectors/SettingMenu.svelte';
	import Loadable from '#lib/components/app/misc/Loadable.svelte';
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import { getPermissions, putPermissions } from '#lib/services/connector-permissions.service.ts';
	import { describeError } from '#lib/services/store-error.ts';
	import { connectorPermissions } from '#lib/stores/connector-permissions.svelte.ts';
	import type { PermissionGroup, PermissionSetting, PermissionsDetail } from '#lib/utils/connector-permissions.ts';
	import { SIGNED_IN_SOURCE } from '#lib/utils/signed-in-access.ts';
	import { onMount } from 'svelte';

	const JOBS = 'Jobs that have it in their Access tab use it without asking.';
	const LEVELS: { group: PermissionGroup; title: string; line: string; lines: Partial<Record<PermissionSetting, string>> }[] = [
		{
			group: 'reads',
			line: 'Look at a page you are signed in to, as you.',
			lines: { allow: 'Reads your signed-in pages without asking.', ask: `Asks you each time in a chat. ${JOBS}`, blocked: 'Refused, in chats and in jobs.' },
			title: 'Reading'
		},
		{
			group: 'changes',
			line: 'Open pages, click and type as you. Running code always asks.',
			lines: { allow: 'Opens, clicks and types as you without asking.', ask: `Asks you each time in a chat. ${JOBS}`, blocked: 'Refused, in chats and in jobs.' },
			title: 'Acting as you'
		}
	];

	let detail = $state<PermissionsDetail | null>(null);
	let loaded = $state(false);
	let error = $state('');
	let saving = $state(false);
	let note = $state('');
	let noteIsError = $state(false);

	async function load(): Promise<void> {
		try {
			detail = await getPermissions(SIGNED_IN_SOURCE);
			error = '';
		} catch (failure) {
			error = describeError(failure);
		} finally {
			loaded = true;
		}
	}

	async function save(group: PermissionGroup, next: PermissionSetting): Promise<void> {
		saving = true;

		try {
			detail = await putPermissions(SIGNED_IN_SOURCE, { groups: { [group]: next } });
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

<section class="flex flex-col gap-3 border-b border-border pb-4" data-testid="signedin-access">
	<Loadable onretry={load} state={{ count: detail === null ? 0 : 1, failed: error !== '' && detail === null, loaded }} testid="signedin-access" what="the signed-in browser setting">
		{#snippet skeleton()}
			<SkeletonBlock class="h-24 w-full" />
		{/snippet}

		{#if detail}
			<h2 class="text-body-sm font-medium">Assistant access</h2>

			{#if detail.damaged}
				<DamagedReset id={SIGNED_IN_SOURCE} onreset={() => void load()} text={detail.damagedText} />
			{/if}

			{#each LEVELS as level (level.group)}
				<div class="flex flex-wrap items-center justify-between gap-3" data-testid="signedin-access-{level.group}">
					<div class="min-w-0">
						<h3 class="text-body-sm">{level.title}</h3>

						<p class="text-caption text-muted-foreground" data-testid="signedin-access-line">{level.line} Every site.</p>
					</div>

					<div class="max-md:w-full">
						<SettingMenu disabled={saving || detail.damaged} full={true} lines={level.lines} onchange={(next) => void save(level.group, next)} testid="signedin-access-{level.group}-setting" value={detail.damaged ? 'blocked' : detail.groups[level.group].setting} what="The assistant: {level.title.toLowerCase()} in the signed-in browser" />
					</div>
				</div>
			{/each}

			{#if note}
				<p class="text-caption {noteIsError ? 'text-destructive' : 'text-muted-foreground'}" data-testid="signedin-access-note" role={noteIsError ? 'alert' : 'status'}>{note}</p>
			{/if}
		{/if}
	</Loadable>
</section>
