<script lang="ts">
	/**
	 * A connector's Permissions tab: what the assistant may do with each of its tools. Two groups ("Read-only tools", "Can change things"), each with
	 * one setting menu that sets every tool in it ("Mixed" when they differ), and a table of tools: name, one clipped line, a setting menu and a chevron
	 * at the far right to that tool's own page (full text and inputs, read-only). On a phone a tool is one row that opens its page, with its setting as a
	 * small label under the name (changed there), and each group's setting is a full-width menu. Settings are saved by the chat store at once.
	 */
	import DamagedReset from './DamagedReset.svelte';
	import SettingMenu from './SettingMenu.svelte';
	import { SETTING_ICONS } from './setting-icons.ts';
	import { toolHref } from './connector-action.ts';
	import CountBadge from '#lib/components/app/badges/CountBadge.svelte';
	import Hint from '#lib/components/app/misc/Hint.svelte';
	import Loadable from '#lib/components/app/misc/Loadable.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { getPermissions, putPermissions } from '#lib/services/connector-permissions.service.ts';
	import { describeError } from '#lib/services/store-error.ts';
	import { connectorPermissions } from '#lib/stores/connector-permissions.svelte.ts';
	import { GROUP_TITLE, GROUPS, type PermissionGroup, type PermissionSetting, type PermissionsDetail, SETTING_WORDS } from '#lib/utils/connector-permissions.ts';
	import CaretRightIcon from 'phosphor-svelte/lib/CaretRightIcon';
	import { onMount } from 'svelte';

	interface Props {
		/** the Connectors-page id (`mcp:<server>`, `google:<email>`) */
		id: string;
		/** the connector is switched off: its tools cannot be listed, so say so instead of asking */
		off: boolean;
	}

	let { id, off }: Props = $props();

	let detail = $state<PermissionsDetail | null>(null);
	let error = $state('');
	let loaded = $state(false);
	let saving = $state(false);
	let note = $state('');
	let noteIsError = $state(false);

	const HINTS: Record<PermissionGroup, (claimed: boolean) => string> = {
		changes: () => 'These can create, change or delete things. Anything that is not clearly read-only is here.',
		reads: (claimed) => (claimed ? 'These say they only look at things. Margin cannot check that: the server says so itself.' : 'These only look at things.')
	};

	async function load(): Promise<void> {
		if (off) {
			loaded = true;

			return;
		}

		try {
			detail = await getPermissions(id);
			error = '';
		} catch (failure) {
			error = describeError(failure);
		} finally {
			loaded = true;
		}
	}

	async function save(change: Parameters<typeof putPermissions>[1]): Promise<void> {
		saving = true;

		try {
			detail = await putPermissions(id, change);
			note = 'Saved.';
			noteIsError = false;
			void connectorPermissions.refresh(); // a new chat leaves a Blocked tool out from now on
		} catch (failure) {
			note = describeError(failure);
			noteIsError = true;
		} finally {
			saving = false;
		}
	}

	onMount(() => void load());

	const rows = (group: PermissionGroup) => (detail?.tools ?? []).filter((t) => t.group === group);
</script>

<div class="flex flex-col gap-6" data-testid="permissions-tab">
	<p class="text-body-sm text-muted-foreground" data-testid="permissions-explain">Choose what the assistant may do. Blocked tools are not even offered to it.</p>

	{#if off}
		<p class="text-body-sm text-muted-foreground" data-testid="permissions-off">This connector is turned off, so its tools are not listed. Turn it on to choose what the assistant may do with them.</p>
	{:else}
		<Loadable onretry={load} state={{ count: detail?.tools.length ?? 0, failed: error !== '' && detail === null, loaded }} testid="permissions" what="the tools">
			{#snippet skeleton()}
				<SkeletonRows count={5} gapClass="gap-2" rowClass="h-12" />
			{/snippet}

			{#if detail}
				{#if detail.damaged}
					<DamagedReset {id} onreset={() => void load()} text={detail.damagedText} />
				{/if}

				{#if !detail.ok}
					<p class="text-body-sm text-muted-foreground" data-testid="permissions-unlisted">{detail.reason || 'The tools could not be listed.'} Try again in a moment.</p>
				{:else if detail.tools.length === 0}
					<p class="text-body-sm text-muted-foreground" data-testid="permissions-empty">This connector has no tools.</p>
				{/if}

				{#each GROUPS.filter((g) => rows(g).length > 0) as group (group)}
					{@const state = detail.groups[group]}

					<section data-testid="perm-group-{group}">
						<div class="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
							<div class="flex items-center gap-2 text-body-sm font-medium">
								<Hint text={HINTS[group](detail.claimed)}>{GROUP_TITLE[group]}</Hint>

								<CountBadge count={rows(group).length} data-testid="perm-group-{group}-count" tone="quiet" />
							</div>

							<div class="max-md:w-full">
								<SettingMenu disabled={saving} full={true} noAllow={state.noAllow} onchange={(next) => void save({ groups: { [group]: next } })} testid="perm-group-{group}-setting" value={state.setting} what={GROUP_TITLE[group]} />
							</div>
						</div>

						<ul class="flex flex-col">
							{#each rows(group) as tool (tool.name)}
								{@const Icon = SETTING_ICONS[tool.setting]}

								<li class="flex items-center gap-2 border-b border-border" data-setting={tool.setting} data-testid="perm-tool" data-tool={tool.name}>
									<a class="block min-h-11 min-w-0 flex-1 py-2 hover:text-foreground" data-testid="perm-tool-open" href={toolHref(id, tool.name)}>
										<span class="block truncate text-body-sm font-medium">{tool.name}</span>

										<span class="block truncate text-caption text-muted-foreground">{tool.description || tool.title}</span>

										<span class="mt-0.5 flex items-center gap-1.5 text-caption text-muted-foreground md:hidden" data-testid="perm-tool-label"><Icon size={14} weight="bold" />{SETTING_WORDS[tool.setting].label}</span>
									</a>

									<div class="hidden md:block">
										<SettingMenu disabled={saving} noAllow={tool.noAllow} onchange={(next: PermissionSetting) => void save({ tools: { [tool.name]: next } })} testid="perm-tool-setting" value={tool.setting} what={tool.name} />
									</div>

									<a aria-hidden="true" class="flex size-11 shrink-0 items-center justify-center text-muted-foreground lg:size-8" data-testid="perm-tool-chevron" href={toolHref(id, tool.name)} tabindex="-1"><CaretRightIcon size={16} /></a>
								</li>
							{/each}
						</ul>
					</section>
				{/each}

				{#if note}
					<p aria-live="polite" class="text-body-sm {noteIsError ? 'text-destructive' : 'text-muted-foreground'}" data-testid="permissions-note">{note}</p>
				{/if}
			{/if}
		</Loadable>
	{/if}
</div>
