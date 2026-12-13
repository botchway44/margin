<script lang="ts">
	/**
	 * One tool of a connector, read-only: its full text and the inputs it asks for, exactly as the connector describes them (shown as plain text,
	 * never as markup), and the tool's setting. The words come from outside for a server's tool, so the page says so.
	 */
	import { overviewHref, permissionsHref } from './connector-action.ts';
	import SettingMenu from './SettingMenu.svelte';
	import Hint from '#lib/components/app/misc/Hint.svelte';
	import Loadable from '#lib/components/app/misc/Loadable.svelte';
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import { ROUTES } from '#lib/constants/index.ts';
	import { getToolFull, putPermissions } from '#lib/services/connector-permissions.service.ts';
	import { describeError } from '#lib/services/store-error.ts';
	import { connectorEntries as store } from '#lib/stores/connector-entries.svelte.ts';
	import { connectorPermissions } from '#lib/stores/connector-permissions.svelte.ts';
	import { type PermissionSetting, SETTING_WORDS, type ToolFull } from '#lib/utils/connector-permissions.ts';
	import { resolve } from '$app/paths';
	import { onDestroy, onMount } from 'svelte';

	let { id, name }: { id: string; name: string } = $props();

	let full = $state<{ tool: ToolFull; claimed: boolean; label: string } | null>(null);
	let error = $state('');
	let loaded = $state(false);
	let saving = $state(false);
	let note = $state('');
	let noteIsError = $state(false);

	const entry = $derived(store.entries.find((e) => e.id === id));

	async function load(): Promise<void> {
		try {
			full = await getToolFull(id, name);
			error = '';
		} catch (failure) {
			error = describeError(failure);
		} finally {
			loaded = true;
		}
	}

	async function choose(next: PermissionSetting): Promise<void> {
		saving = true;

		try {
			await putPermissions(id, { tools: { [name]: next } });
			note = 'Saved.';
			noteIsError = false;
			void connectorPermissions.refresh();
			await load();
		} catch (failure) {
			note = describeError(failure);
			noteIsError = true;
		} finally {
			saving = false;
		}
	}

	onMount(() => {
		store.start();
		void load();
	});
	onDestroy(() => store.stop());
</script>

<div class="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 pb-12 pt-(--page-top) md:px-8 md:pt-8" data-testid="tool-detail">
	<nav class="text-body-sm text-muted-foreground" data-testid="tool-breadcrumb">
		<a class="hover:text-foreground" href={resolve(ROUTES.CONNECTORS)}>Connectors</a>

		<span aria-hidden="true"> / </span>

		<a class="hover:text-foreground" href={overviewHref(id)}>{entry?.title ?? 'Connector'}</a>

		<span aria-hidden="true"> / </span>

		<a class="hover:text-foreground" data-testid="tool-back-permissions" href={permissionsHref(id)}>Permissions</a>
	</nav>

	<Loadable onretry={load} state={{ count: full ? 1 : 0, failed: error !== '' && full === null, loaded }} testid="tool" what="this tool">
		{#snippet skeleton()}
			<div class="flex flex-col gap-4"><SkeletonBlock class="h-10 w-2/3" /><SkeletonBlock class="h-11 w-64" /><SkeletonBlock class="h-32 w-full" /></div>
		{/snippet}

		{#if full}
			<div class="flex flex-col gap-1">
				<h1 class="font-serif text-display font-normal tracking-tight break-words" data-testid="tool-title">{full.tool.name}</h1>

				<p class="text-body-sm text-muted-foreground" data-testid="tool-source">From {full.label}</p>
			</div>

			<section class="flex flex-col gap-2" data-testid="tool-setting-block">
				<h2 class="text-title">What the assistant may do</h2>

				<div class="max-md:w-full md:w-72"><SettingMenu disabled={saving} full={true} noAllow={full.tool.noAllow} onchange={(next) => void choose(next)} testid="tool-setting" value={full.tool.setting} what={full.tool.name} /></div>

				<p class="text-body-sm text-muted-foreground" data-testid="tool-setting-line">{SETTING_WORDS[full.tool.setting].line}</p>

				{#if note}<p aria-live="polite" class="text-body-sm {noteIsError ? 'text-destructive' : 'text-muted-foreground'}" data-testid="tool-note">{note}</p>{/if}
			</section>

			<section class="flex flex-col gap-2" data-testid="tool-text">
				<h2 class="text-title"><Hint text={full.claimed ? 'Written by the server. Whether it only reads is its own claim: Margin cannot check that.' : 'Written by Margin.'}>What it says it does</Hint></h2>

				<p class="text-body-sm break-words whitespace-pre-wrap" data-testid="tool-description">{full.tool.description || 'It gives no description.'}</p>

				<p class="text-caption text-muted-foreground" data-testid="tool-group">{full.tool.group === 'reads' ? (full.claimed ? 'Says it only looks at things.' : 'Only looks at things.') : 'Can change things, or says nothing about it.'}</p>
			</section>

			<section class="flex min-w-0 flex-col gap-2" data-testid="tool-inputs">
				<h2 class="text-title">What it asks for</h2>

				<pre class="max-h-96 max-w-full overflow-auto rounded-md bg-(--surface-code) px-3 py-2 font-mono text-caption whitespace-pre-wrap break-words" data-testid="tool-schema">{full.tool.schema}</pre>
			</section>
		{/if}
	</Loadable>
</div>
