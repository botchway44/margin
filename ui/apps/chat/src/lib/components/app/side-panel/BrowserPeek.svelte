<script lang="ts">
	/**
	 * The agent's browsers, and yours to drive: type an address (or pick a bookmark) and open it in the visible
	 * window or the hidden browser the agent uses. The hidden browser's page is shown as a picture you can click and
	 * type into, so you can take it somewhere yourself (and sign in to a site) before handing it to the agent.
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import AskPictureView from '#lib/components/app/ask/AskPictureView.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { appStorage } from '#lib/services/app-storage.ts';
	import { STORE_URL } from '#lib/services/remote-db.ts';
	import { describeError } from '#lib/services/store-error.ts';
	import { conversationsStore } from '#lib/stores/index.ts';
	import AppWindowIcon from 'phosphor-svelte/lib/AppWindowIcon';
	import ArrowClockwiseIcon from 'phosphor-svelte/lib/ArrowClockwiseIcon';
	import ArrowLeftIcon from 'phosphor-svelte/lib/ArrowLeftIcon';
	import GlobeIcon from 'phosphor-svelte/lib/GlobeIcon';
	import StarIcon from 'phosphor-svelte/lib/StarIcon';
	import XIcon from 'phosphor-svelte/lib/XIcon';
	import { onMount } from 'svelte';

	interface Tab {
		where: 'background' | 'app';
		tab: number;
		url: string;
		title: string;
	}

	interface Bookmark {
		title: string;
		url: string;
	}

	const BOOKMARKS_KEY = 'Margin.bookmarks';
	const VIEW_WIDTH = 1280; // the hidden browser's page width (headless_daemon.py)
	const none = (): Record<string, unknown> => ({});
	/** A failed call, with what went wrong in words (an app opened before this panel existed has no handler yet). */
	const failed = (error: unknown): Record<string, unknown> => {
		const text = describeError(error);

		return { error: /No handler registered|not allowed/i.test(text) ? 'The desktop app was opened before this existed: quit it (Cmd+Q) and open it again.' : text, ok: false };
	};
	const desktop = typeof window !== 'undefined' ? window.desktop : undefined;

	let tabs = $state<Tab[] | null>(null);
	let picked = $state<Tab | null>(null);
	let shot = $state<string | null>(null);
	let note = $state('');
	let address = $state('');
	let target = $state<'background' | 'app'>(desktop?.browser ? 'app' : 'background');
	let typing = $state('');
	let bookmarks = $state<Bookmark[]>(readBookmarks());

	function readBookmarks(): Bookmark[] {
		try {
			const value: unknown = JSON.parse(appStorage.getItem(BOOKMARKS_KEY) ?? '[]');

			return Array.isArray(value) ? value.flatMap((b) => (typeof b === 'object' && b !== null && 'url' in b && typeof b.url === 'string' ? [{ title: 'title' in b && typeof b.title === 'string' ? b.title : b.url, url: b.url }] : [])) : [];
		} catch {
			return [];
		}
	}

	function saveBookmarks(next: Bookmark[]) {
		bookmarks = next;
		appStorage.setItem(BOOKMARKS_KEY, JSON.stringify(next));
	}

	function asTabs(value: unknown, where: Tab['where']): Tab[] {
		if (!Array.isArray(value)) return [];

		return value.flatMap((t) => (typeof t === 'object' && t !== null && 'tab' in t ? [{ tab: Number(t.tab), title: 'title' in t ? String(t.title) : '', url: 'url' in t ? String(t.url) : '', where }] : []));
	}

	async function background(body: Record<string, unknown>): Promise<Record<string, unknown>> {
		const response = await fetch(`${STORE_URL}/api/browser/run`, { body: JSON.stringify(body), headers: { 'content-type': 'application/json' }, method: 'POST' });

		return response.json();
	}

	async function load() {
		const [bg, app] = await Promise.all([background({ action: 'tabs' }).catch(none), desktop?.browser ? desktop.browser.run('tabs').catch(none) : Promise.resolve(none())]);

		tabs = [...asTabs(bg.tabs, 'background'), ...asTabs(app.tabs, 'app')];
	}

	async function pick(tab: Tab) {
		picked = tab;
		await picture();
	}

	async function picture() {
		if (!picked) return;

		note = 'Taking a picture...';
		const reply = picked.where === 'background' ? await background({ action: 'screenshot', tab: picked.tab }).catch(none) : await (desktop?.browser?.run('screenshot', { tab: picked.tab }).catch(none) ?? Promise.resolve(none()));

		shot = typeof reply.png === 'string' ? `data:image/png;base64,${reply.png}` : null;
		note = shot ? '' : String(reply.error ?? 'No picture: the tab may be gone.');
	}

	/** Open an address the person typed (or a bookmark) in the chosen browser. */
	async function go(url: string) {
		const clean = url.trim();

		if (!clean) return;

		const full = /^[a-z]+:\/\//i.test(clean) ? clean : `https://${clean}`;

		note = 'Opening...';
		const reply = target === 'background' ? await background({ action: 'open', url: full }).catch(failed) : await (desktop?.browser?.run('open', { chat: conversationsStore.activeConversation?.id, url: full }).catch(failed) ?? Promise.resolve(failed('The visible window only exists in the desktop app.')));

		if (reply.ok !== true) return void (note = `It did not open: ${String(reply.error ?? 'no reason was given')}`);

		if (target === 'app') void desktop?.services?.run('show', { name: 'browser' });

		await load();
		const opened = (tabs ?? []).find((t) => t.where === target && t.tab === Number(reply.tab));

		if (opened) await pick(opened);
		else note = '';
	}

	/** A click on the hidden browser's picture goes to the same point on the page. */
	async function clickPicture(event: MouseEvent) {
		if (!picked || picked.where !== 'background') return;

		const image = event.currentTarget as HTMLImageElement;
		const scale = VIEW_WIDTH / image.clientWidth;

		await background({ action: 'click_at', tab: picked.tab, x: Math.round(event.offsetX * scale), y: Math.round(event.offsetY * scale) });
		setTimeout(() => void picture(), 600);
	}

	async function typeIntoPage(submit: boolean) {
		if (!picked || picked.where !== 'background' || !typing) return;

		await background({ action: 'type_text', tab: picked.tab, text: typing });

		if (submit) await background({ action: 'press', key: 'Enter', tab: picked.tab });

		typing = '';
		setTimeout(() => void picture(), 800);
	}

	const isBookmarked = $derived(picked ? bookmarks.some((b) => b.url === picked?.url) : false);

	onMount(() => void load());
</script>

<div class="flex h-full min-h-0 flex-col" data-testid="browser-peek">
	<div class="space-y-2 border-b border-border px-3 py-2">
		<form class="flex flex-wrap items-center gap-1.5" onsubmit={(event) => { event.preventDefault(); void go(address); }}>
			<label class="flex min-w-40 flex-1 basis-48 items-center gap-2 rounded-lg bg-muted px-2.5 py-1.5">
				<GlobeIcon class="shrink-0 text-muted-foreground" size={16} />

				<input bind:value={address} class="min-w-0 flex-1 border-0 bg-transparent p-0 text-body-sm shadow-none ring-0 outline-none focus:ring-0" data-testid="browser-address" placeholder="Type an address" />
			</label>

			<select bind:value={target} aria-label="Open it in" class="rounded-lg border bg-background px-1.5 py-1.5 text-caption" data-testid="browser-target">
				{#if desktop?.browser}<option value="app">Window</option>{/if}

				<option value="background">Hidden</option>
			</select>

			<Button disabled={!address.trim()} size="sm" type="submit">Go</Button>
		</form>

		<div class="flex flex-wrap items-center gap-1.5">
			{#each bookmarks as b (b.url)}
				<span class="flex max-w-40 items-center rounded-full bg-muted text-caption">
					<button class="min-w-0 truncate py-0.5 pl-2.5 pr-1 hover:text-foreground" data-testid="bookmark" onclick={() => go(b.url)} title={b.url} type="button">{b.title}</button>

					<button aria-label="Remove the bookmark {b.title}" class="pr-1.5 text-muted-foreground hover:text-foreground" onclick={() => saveBookmarks(bookmarks.filter((x) => x.url !== b.url))} type="button"><XIcon size={12} /></button>
				</span>
			{/each}

			<span class="flex-1"></span>

			<Button aria-label="Refresh" onclick={() => { void load(); void picture(); }} size="sm" variant="ghost"><ArrowClockwiseIcon size={16} /></Button>

			{#if desktop?.services}
				<Button onclick={() => desktop?.services?.run('show', { name: 'browser' })} size="sm" variant="ghost"><AppWindowIcon size={16} /> Window</Button>
			{/if}
		</div>
	</div>

	<div class="min-h-0 flex-1 overflow-auto p-3">
		{#if picked}
			<div class="mb-2 flex items-center gap-1.5">
				<Button aria-label="Back to the list" onclick={() => { picked = null; shot = null; }} size="sm" variant="ghost"><ArrowLeftIcon size={16} /></Button>

				<div class="min-w-0 flex-1">
					<div class="truncate text-body-sm">{picked.title || picked.url}</div>

					<div class="truncate text-caption text-muted-foreground">{picked.where === 'background' ? 'Hidden browser' : 'Visible window'} · {picked.url}</div>
				</div>

				<Button aria-label={isBookmarked ? 'Remove the bookmark' : 'Bookmark this page'} data-testid="bookmark-toggle" onclick={() => (picked && (isBookmarked ? saveBookmarks(bookmarks.filter((b) => b.url !== picked?.url)) : saveBookmarks([...bookmarks, { title: picked.title || picked.url, url: picked.url }])))} size="sm" variant="ghost">
					<StarIcon size={16} weight={isBookmarked ? 'fill' : 'regular'} />
				</Button>
			</div>

			<div class="overflow-hidden rounded-lg border border-border">
				{#if shot}
					<!-- Select (the default) keeps clicking the page; Area and Draw pick a part of this picture for the chat (the picture is cut here, never taken again) -->
					<AskPictureView alt="What the page shows now" class="" fill imgClass={picked.where === 'background' ? 'cursor-pointer' : ''} imgTestid="browser-shot" onpicture={clickPicture} surface={{ from: picked.where === 'background' ? 'hidden-web' : 'web', title: picked.title || picked.url, where: picked.url }} url={shot} />
				{:else}<p class="p-3 text-caption text-muted-foreground">{note}</p>{/if}
			</div>

			{#if picked.where === 'background'}
				<form class="mt-2 flex gap-1.5" onsubmit={(event) => { event.preventDefault(); void typeIntoPage(true); }}>
					<input bind:value={typing} class="min-w-0 flex-1 rounded-lg border bg-background px-2.5 py-1.5 text-body-sm" data-testid="browser-type" placeholder="Click a field above, then type here" />

					<Button disabled={!typing} onclick={() => typeIntoPage(false)} size="sm" variant="secondary">Type</Button>

					<Button disabled={!typing} size="sm" type="submit">Type + Enter</Button>
				</form>

				<p class="mt-1 text-caption-sm text-muted-foreground">Click the picture to click the page. What you type goes to the hidden browser only.</p>
			{/if}
		{:else}
			{#if tabs === null}
				<SkeletonRows count={2} gapClass="gap-1" rowClass="h-[3.25rem] rounded-lg" />
			{:else if tabs.length === 0}
				<p class="text-body-sm text-muted-foreground">No pages open. Type an address above, or ask me to browse for you.</p>
			{/if}

			{#if note}<p class="mb-2 text-caption text-muted-foreground">{note}</p>{/if}

			<div class="flex flex-col gap-1">
				{#each tabs ?? [] as tab (`${tab.where}-${tab.tab}`)}
					<button class="flex min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-muted" data-testid="browser-tab" onclick={() => pick(tab)} type="button">
						<GlobeIcon class="shrink-0 text-muted-foreground" size={16} />

						<span class="min-w-0 flex-1">
							<span class="block truncate text-body-sm">{tab.title || tab.url || 'New tab'}</span>

							<span class="block truncate text-caption text-muted-foreground">{tab.where === 'background' ? 'Hidden browser' : 'Visible window'} · {tab.url}</span>
						</span>
					</button>
				{/each}
			</div>
		{/if}
	</div>
</div>
