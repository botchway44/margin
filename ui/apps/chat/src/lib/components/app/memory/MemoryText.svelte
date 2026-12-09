<script lang="ts">
	/**
	 * One note as a page. A thing remembered in a chat is plain read-only text. Your own rules and progress open the one editor: a text box, a Save
	 * button that stays off until something changed, and the words the store gives back when the note changed meanwhile (the model may edit the same
	 * file in a chat) or is too long. Leaving with unsaved words asks once, right here, instead of losing them.
	 */
	import MemoryFrame from './MemoryFrame.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { Textarea } from '@ggml-org/llama-ui/ui/textarea';
	import ActionButton from '#lib/components/app/misc/ActionButton.svelte';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { getText, type MemoryText, saveMeNote } from '#lib/services/memory-page.service.ts';
	import { describeError, StoreError } from '#lib/services/store-error.ts';
	import { createMemoryLoad } from '#lib/utils/memory-load.svelte.ts';
	import { chatTitle, memoryLinks } from '#lib/utils/memory-page.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { beforeNavigate } from '$app/navigation';
	import { onMount } from 'svelte';

	/** `me` for your own notes, `chat` for one remembered in a chat (then `conv` is that chat) */
	let {
		conv = '',
		keyName,
		scope
	}: { conv?: string; keyName: MemoryText['key']; scope: 'me' | 'chat' } = $props();

	const note = createMemoryLoad(() => getText(scope, keyName, conv));
	let draft = $state('');
	let version = $state('');
	let saving = $state(false);
	let message = $state('');
	let messageIsError = $state(false);
	let stale = $state(false);
	let leaving = $state<string | null>(null);
	/** the person's own words, kept beside the new text after the note changed under them (never thrown away) */
	let mine = $state<string | null>(null);
	let allowLeave = false;

	const changed = $derived(note.data !== null && note.data.editable && draft !== note.data.text);
	/** words that would be lost by leaving: the box, or the person's own words kept beside a newer text */
	const dirty = $derived(changed || (mine !== null && mine !== ''));
	const limit = $derived(note.data?.limit ?? 0);
	const tooLong = $derived(limit > 0 && draft.length > limit);

	async function open(): Promise<void> {
		await note.load();

		if (note.data) {
			draft = note.data.text;
			version = note.data.version;
		}
	}

	onMount(() => void open());

	async function save(): Promise<void> {
		if (
			!note.data ||
			!changed ||
			tooLong ||
			saving ||
			(keyName !== 'rules' && keyName !== 'progress')
		)
			return;

		saving = true;
		message = '';

		try {
			const saved = await saveMeNote(keyName, draft, version);

			version = saved.version;
			note.set({ ...note.data, text: draft, version: saved.version });
			message = 'Saved. The model reads it the next time a chat starts or is compacted.';
			messageIsError = false;
			stale = false;
		} catch (error) {
			message = describeError(error);
			messageIsError = true;
			stale = error instanceof StoreError && error.status === 409;
		} finally {
			saving = false;
		}
	}

	/** the note changed under the editor: show the new text, and keep the person's own words beside it until they choose what to do with them */
	async function reload(): Promise<void> {
		mine = draft;
		message = '';
		stale = false;
		await open();
	}

	/** put the person's own words back in the box; the next Save then replaces the new text on purpose */
	function useMine(): void {
		if (mine !== null) draft = mine;

		mine = null;
	}

	beforeNavigate((navigation) => {
		if (!dirty || allowLeave || !navigation.to) return;

		navigation.cancel();
		leaving = navigation.to.url.href;
	});

	function leave(): void {
		const to = leaving;

		allowLeave = true;

		if (to) void goto(to);
	}

	const crumbs = $derived(
		scope === 'me'
			? [{ href: memoryLinks.list(), label: 'Memory' }, { label: note.data?.title ?? 'Note' }]
			: [
					{ href: memoryLinks.list(), label: 'Memory' },
					{ href: memoryLinks.chat(conv), label: chatTitle(note.data?.chatName ?? null) },
					{ label: note.data?.title ?? 'Note' }
				]
	);
</script>

<MemoryFrame
	{crumbs}
	subtitle={note.data?.editable
		? 'Your own words. Changes are kept only when you press Save.'
		: scope === 'chat'
			? 'Read only.'
			: (note.data?.reason ?? 'Read only.')}
	testid="memory-text"
	title={note.data?.title ?? 'Note'}
>
	{#if note.missing}
		<p class="text-body-sm text-muted-foreground" data-testid="memory-text-gone">
			That note is empty or gone. <a class="underline" href={memoryLinks.list()}>Back to Memory</a>
		</p>
	{:else if note.view === 'error'}
		<LoadError onretry={() => note.retry()} testid="memory-text" what="this note" />
	{:else if note.view === 'loading' || !note.data}
		<div aria-busy="true" data-testid="memory-text-loading">
			<SkeletonRows count={4} gapClass="gap-2" rowClass="h-6 rounded-md" />
		</div>
	{:else if note.data.editable}
		<div class="flex flex-col gap-3">
			<Textarea
				bind:value={draft}
				aria-label={note.data.title}
				class="min-h-72 text-body-sm"
				data-testid="memory-editor"
				oninput={() => (message = '')}
				placeholder="Write it in plain words, one idea per line."
			/>

			<div class="flex flex-wrap items-center gap-3">
				<ActionButton
					busy={saving}
					busyLabel="Saving..."
					data-testid="memory-save"
					disabled={!changed || tooLong || saving}
					onclick={save}
					verb="Save"
				/>

				<span
					class="text-caption {tooLong ? 'text-destructive' : 'text-muted-foreground'}"
					data-testid="memory-count"
					>{draft.length.toLocaleString()} of {limit.toLocaleString()} characters{tooLong
						? ' · too long'
						: ''}{dirty ? ' · not saved yet' : ''}</span
				>
			</div>

			{#if message}
				<p
					class="text-body-sm {messageIsError ? 'text-destructive' : 'text-muted-foreground'}"
					data-testid="memory-message"
					role={messageIsError ? 'alert' : 'status'}
				>
					{message}
				</p>

				{#if stale}<Button
						class="self-start max-md:min-h-11"
						data-testid="memory-reload"
						onclick={reload}
						size="sm"
						variant="outline">Open the new text</Button
					>{/if}
			{/if}

			{#if mine !== null}
				<div
					class="flex flex-col gap-2 rounded-lg bg-muted p-3 text-body-sm"
					data-testid="memory-mine"
				>
					<p class="font-medium">Your words, not saved</p>

					<div class="break-words whitespace-pre-wrap" data-testid="memory-mine-text">{mine}</div>

					<div class="flex flex-wrap gap-2">
						<Button
							class="max-md:min-h-11"
							data-testid="memory-use-mine"
							onclick={useMine}
							size="sm"
							variant="outline">Use my words instead</Button
						>

						<Button
							class="max-md:min-h-11"
							data-testid="memory-discard-mine"
							onclick={() => (mine = null)}
							size="sm"
							variant="ghost">Discard my words</Button
						>
					</div>
				</div>
			{/if}

			{#if leaving}
				<div
					class="flex flex-wrap items-center gap-3 rounded-lg bg-muted p-3 text-body-sm"
					data-testid="memory-leave"
				>
					<span class="min-w-0 flex-1 basis-48">You have words that are not saved.</span>

					<Button
						class="max-md:min-h-11"
						data-testid="memory-stay"
						onclick={() => (leaving = null)}
						size="sm"
						variant="outline">Keep editing</Button
					>

					<Button
						class="max-md:min-h-11"
						data-testid="memory-leave-anyway"
						onclick={leave}
						size="sm"
						variant="ghost">Leave without saving</Button
					>
				</div>
			{/if}
		</div>
	{:else}
		<div class="flex flex-col gap-3">
			<div class="text-body-sm break-words whitespace-pre-wrap" data-testid="memory-plain">
				{note.data.text}
			</div>

			{#if note.data.truncated}<p
					class="text-caption text-muted-foreground"
					data-testid="memory-cut"
				>
					Only the first part is shown: the file is longer.
				</p>{/if}
		</div>
	{/if}
</MemoryFrame>
