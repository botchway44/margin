<script lang="ts">
	/**
	 * The one editor of a pin's words (docs/plans/pins.md section 8): a text box, a Save that stays off until something changed, and the store's own words
	 * when it refuses (another pin says the same, the pins are full). After Save the pin's page opens again. The model hears of the change on the next message.
	 */
	import MemoryFrame from './MemoryFrame.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { Textarea } from '@ggml-org/llama-ui/ui/textarea';
	import ActionButton from '#lib/components/app/misc/ActionButton.svelte';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { MEMORY_LIMITS } from '#lib/constants/memory-limits.constants.ts';
	import { getChat } from '#lib/services/memory-page.service.ts';
	import { editPin } from '#lib/services/pins.service.ts';
	import { readPinsPage } from '#lib/services/pins-page.service.ts';
	import { describeError } from '#lib/services/store-error.ts';
	import { createMemoryLoad } from '#lib/utils/memory-load.svelte.ts';
	import { chatTitle, memoryLinks } from '#lib/utils/memory-page.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { onMount } from 'svelte';

	let { id, pid }: { id: string; pid: string } = $props();

	const pins = createMemoryLoad(() => readPinsPage(id));
	const chat = createMemoryLoad(() => getChat(id));
	let draft = $state('');
	let saving = $state(false);
	let message = $state('');

	const pin = $derived(pins.data?.pins.find((p) => p.id === pid) ?? null);
	const limit = MEMORY_LIMITS.PINNED_MAX_FACT_CHARS;
	const changed = $derived(pin !== null && draft.trim() !== '' && draft.trim() !== pin.text);
	const tooLong = $derived(draft.length > limit);

	onMount(async () => {
		void chat.load();
		await pins.load();
		draft = pin?.text ?? '';
	});

	async function save(): Promise<void> {
		if (!pin || !changed || tooLong || saving) return;

		saving = true;
		message = '';

		try {
			await editPin(id, pid, draft);
			await goto(memoryLinks.pin(id, pid));
		} catch (error) {
			message = describeError(error);
		} finally {
			saving = false;
		}
	}
</script>

<MemoryFrame
	crumbs={[
		{ href: memoryLinks.list(), label: 'Memory' },
		{ href: memoryLinks.chat(id), label: chatTitle(chat.data?.name ?? null) },
		{ href: memoryLinks.pin(id, pid), label: 'Pin' },
		{ label: 'Edit' }
	]}
	subtitle="Your own words. The model hears of the change on your next message."
	testid="memory-pin-editor"
	title="Edit the pin"
>
	{#if pins.view === 'error'}
		<LoadError onretry={() => pins.retry()} testid="memory-pin-editor" what="this pin" />
	{:else if pins.view === 'loading' || !pins.data}
		<div aria-busy="true" data-testid="memory-pin-editor-loading">
			<SkeletonRows count={3} gapClass="gap-2" rowClass="h-6 rounded-md" />
		</div>
	{:else if !pin}
		<p class="text-body-sm text-muted-foreground" data-testid="memory-pin-editor-gone">
			That pin is not in this chat's list, so it cannot be edited. <a
				class="underline"
				href={memoryLinks.chat(id)}>Back to the chat's memory</a
			>
		</p>
	{:else}
		<div class="flex flex-col gap-3">
			<Textarea
				bind:value={draft}
				aria-label="The words of this pin"
				class="min-h-40 text-body-sm"
				data-testid="memory-pin-input"
				oninput={() => (message = '')}
			/>

			<div class="flex flex-wrap items-center gap-3">
				<ActionButton
					busy={saving}
					busyLabel="Saving..."
					data-testid="memory-pin-save"
					disabled={!changed || tooLong || saving}
					onclick={save}
					verb="Save"
				/>

				<Button
					class="max-md:min-h-11"
					data-testid="memory-pin-cancel"
					onclick={() => goto(memoryLinks.pin(id, pid))}
					size="sm"
					variant="ghost">Cancel</Button
				>

				<span
					class="text-caption {tooLong ? 'text-destructive' : 'text-muted-foreground'}"
					data-testid="memory-pin-count"
					>{draft.length.toLocaleString()} of {limit.toLocaleString()} characters{tooLong
						? ' · too long'
						: ''}{changed ? ' · not saved yet' : ''}</span
				>
			</div>

			{#if message}
				<p class="text-body-sm text-destructive" data-testid="memory-pin-message" role="alert">
					{message}
				</p>
			{/if}
		</div>
	{/if}
</MemoryFrame>
