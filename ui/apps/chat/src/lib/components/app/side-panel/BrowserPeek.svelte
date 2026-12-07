<script lang="ts">
	/**
	 * What the agent's browsers have open: the hidden one (in the sandbox, through the chat store) and, in the desktop
	 * app, the visible one. Picking a tab shows a fresh picture of it. The visible window can be brought up from here.
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { STORE_URL } from '#lib/services/remote-db.ts';
	import AppWindowIcon from 'phosphor-svelte/lib/AppWindowIcon';
	import ArrowClockwiseIcon from 'phosphor-svelte/lib/ArrowClockwiseIcon';
	import GlobeIcon from 'phosphor-svelte/lib/GlobeIcon';
	import { onMount } from 'svelte';

	interface Tab {
		where: 'background' | 'app';
		tab: number;
		url: string;
		title: string;
	}

	const none = (): Record<string, unknown> => ({});
	let tabs = $state<Tab[] | null>(null);
	let picked = $state<Tab | null>(null);
	let shot = $state<string | null>(null);
	let note = $state('');
	const desktop = typeof window !== 'undefined' ? window.desktop : undefined;

	function asTabs(value: unknown, where: Tab['where']): Tab[] {
		if (!Array.isArray(value)) return [];

		return value.flatMap((t) => (typeof t === 'object' && t !== null && 'tab' in t ? [{ tab: Number(t.tab), title: 'title' in t ? String(t.title) : '', url: 'url' in t ? String(t.url) : '', where }] : []));
	}

	async function background(body: Record<string, unknown>): Promise<Record<string, unknown>> {
		const response = await fetch(`${STORE_URL}/api/browser/run`, { body: JSON.stringify(body), headers: { 'content-type': 'application/json' }, method: 'POST' });

		return response.json();
	}

	async function load() {
		const [bg, app] = await Promise.all([
			background({ action: 'tabs' }).catch(none),
			desktop?.browser ? desktop.browser.run('tabs').catch(none) : Promise.resolve(none())
		]);

		tabs = [...asTabs(bg.tabs, 'background'), ...asTabs(app.tabs, 'app')];
	}

	async function pick(tab: Tab) {
		picked = tab;
		shot = null;
		note = 'Taking a picture...';
		const reply = tab.where === 'background' ? await background({ action: 'screenshot', tab: tab.tab }).catch(none) : await (desktop?.browser?.run('screenshot', { tab: tab.tab }).catch(none) ?? Promise.resolve(none()));

		shot = typeof reply.png === 'string' ? `data:image/png;base64,${reply.png}` : null;
		note = shot ? '' : String(reply.error ?? 'No picture: the tab may be gone.');
	}

	onMount(() => void load());
</script>

<div class="flex h-full min-h-0 flex-col" data-testid="browser-peek">
	<div class="flex items-center gap-2 border-b border-border px-3 py-2">
		<span class="flex-1 text-body-sm font-medium">The agent's browsers</span>

		<Button aria-label="Refresh" onclick={() => { void load();

 if (picked) void pick(picked); }} size="sm" variant="ghost"><ArrowClockwiseIcon size={16} /></Button>

		{#if desktop?.services}
			<Button onclick={() => desktop?.services?.run('show', { name: 'browser' })} size="sm" variant="secondary"><AppWindowIcon size={16} /> Show the window</Button>
		{/if}
	</div>

	<div class="min-h-0 flex-1 overflow-auto p-3">
		{#if tabs === null}
			<p class="text-body-sm text-muted-foreground">Loading...</p>
		{:else if tabs.length === 0}
			<p class="text-body-sm text-muted-foreground">No pages open. When I browse for you, the pages show up here.</p>
		{/if}

		<div class="flex flex-col gap-1">
			{#each tabs ?? [] as tab (`${tab.where}-${tab.tab}`)}
				<button class="flex min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-muted {picked?.tab === tab.tab && picked?.where === tab.where ? 'bg-muted' : ''}" data-testid="browser-tab" onclick={() => pick(tab)} type="button">
					<GlobeIcon class="shrink-0 text-muted-foreground" size={16} />

					<span class="min-w-0 flex-1">
						<span class="block truncate text-body-sm">{tab.title || tab.url || 'New tab'}</span>

						<span class="block truncate text-caption text-muted-foreground">{tab.where === 'background' ? 'Hidden browser' : 'Visible browser'} · {tab.url}</span>
					</span>
				</button>
			{/each}
		</div>

		{#if picked}
			<div class="mt-3 overflow-hidden rounded-lg border border-border">
				{#if shot}<img alt="What the page shows now" class="w-full" src={shot} />{:else}<p class="p-3 text-caption text-muted-foreground">{note}</p>{/if}
			</div>
		{/if}
	</div>
</div>
