<script lang="ts">
	/**
	 * One pin as a page (docs/plans/pins.md section 8): its words, where they came from, and what can be done with it. Edit opens the editor page;
	 * Remove takes it out of the list and offers Undo right here; a pin the cap moved out (an older pin) is put back with one press. Nothing expands.
	 */
	import MemoryFrame from './MemoryFrame.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { getChat } from '#lib/services/memory-page.service.ts';
	import { goToMessage } from '#lib/services/pin-hand.service.ts';
	import { keepPin, type KeepPlace, removePin, undoPin } from '#lib/services/pins.service.ts';
	import { type PinRecord, readPinsPage } from '#lib/services/pins-page.service.ts';
	import { describeError } from '#lib/services/store-error.ts';
	import { createMemoryLoad } from '#lib/utils/memory-load.svelte.ts';
	import { chatTitle, memoryLinks } from '#lib/utils/memory-page.ts';
	import { pinSourceLine } from '#lib/utils/memory-pins.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { onMount } from 'svelte';

	let { id, pid }: { id: string; pid: string } = $props();

	const pins = createMemoryLoad(() => readPinsPage(id));
	const chat = createMemoryLoad(() => getChat(id));
	/** what the person did on this page: the pin is out of the list (Undo is offered), or the page says why not */
	let removed = $state(false);
	let busy = $state(false);
	let message = $state('');

	const pin = $derived<PinRecord | null>(
		[...(pins.data?.pins ?? []), ...(pins.data?.older ?? [])].find((p) => p.id === pid) ?? null
	);
	const older = $derived(pin?.status === 'older');
	/** where this pin's words are already kept (the notes of the project, the notes for every chat) */
	const keptIn = $derived<readonly KeepPlace[]>(pins.data?.ladder.kept[pid] ?? []);
	const inProject = $derived(pins.data?.ladder.project === true);
	/** what pressing a Keep button did, in words (the store's own words when it refused are in `message`) */
	let keptNote = $state('');
	/** the two steps of the ladder: one label and one line each; the project's only when this chat is in a project */
	const keepRows = $derived([
		{
			done: 'Kept for this project',
			label: 'Keep for this project',
			line: "Adds it to the project's notes, which every chat in the project reads.",
			place: 'project' as const,
			show: inProject
		},
		{
			done: 'Kept for all chats',
			label: 'Keep for all chats',
			line: 'Adds it to your notes, which every chat reads.',
			place: 'me' as const,
			show: true
		}
	]);

	onMount(() => {
		void chat.load();
		void pins.load();
	});

	/** one change at a time; the store's own words say why it was refused (a full list, a pin replaced by a newer one) */
	async function change(action: () => Promise<unknown>, after: () => void): Promise<void> {
		if (busy) return;

		busy = true;
		message = '';
		keptNote = '';

		try {
			await action();
			after();
			await pins.load();
		} catch (error) {
			message = describeError(error);
		} finally {
			busy = false;
		}
	}

	const remove = () =>
		change(
			() => removePin(id, pid),
			() => (removed = true)
		);
	const undo = () =>
		change(
			() => undoPin(id, pid),
			() => (removed = false)
		);
	const keep = (place: KeepPlace) =>
		change(
			async () => {
				const outcome = await keepPin(id, pid, place);

				keptNote =
					outcome === 'already'
						? 'Those words were already there.'
						: place === 'project'
							? "Kept in this project's notes. Every chat in the project reads them now."
							: 'Kept in your notes for every chat. Every chat reads them now.';
			},
			() => undefined
		);
	const putBack = () =>
		change(
			() => undoPin(id, pid),
			() => (removed = false)
		);
</script>

<MemoryFrame
	crumbs={[
		{ href: memoryLinks.list(), label: 'Memory' },
		{ href: memoryLinks.chat(id), label: chatTitle(chat.data?.name ?? null) },
		{ label: 'Pin' }
	]}
	subtitle={pin && !removed ? pinSourceLine(pin) : ''}
	testid="memory-pin"
	title="Pin"
>
	{#if pins.view === 'error'}
		<LoadError onretry={() => pins.retry()} testid="memory-pin" what="this pin" />
	{:else if pins.view === 'loading' || !pins.data}
		<div aria-busy="true" data-testid="memory-pin-loading">
			<SkeletonRows count={3} gapClass="gap-2" rowClass="h-6 rounded-md" />
		</div>
	{:else if removed}
		<div class="flex flex-col gap-3" data-testid="memory-pin-removed">
			<p class="text-body-sm" role="status">Removed from this chat's pins.</p>

			<div class="flex flex-wrap gap-2">
				<Button
					class="max-md:min-h-11"
					data-testid="memory-pin-undo"
					disabled={busy}
					onclick={undo}
					size="sm"
					variant="outline">Undo</Button
				>

				<Button
					class="max-md:min-h-11"
					data-testid="memory-pin-back"
					onclick={() => goto(memoryLinks.chat(id))}
					size="sm"
					variant="ghost">Back to pins</Button
				>
			</div>
		</div>
	{:else if !pin}
		<p class="text-body-sm text-muted-foreground" data-testid="memory-pin-gone">
			That pin is not in this chat's list any more. <a class="underline" href={memoryLinks.chat(id)}
				>Back to the chat's memory</a
			>
		</p>
	{:else}
		<div class="flex flex-col gap-4">
			<div class="text-body break-words whitespace-pre-wrap" data-testid="memory-pin-text">
				{pin.text}
			</div>

			{#if pin.quote && pin.quote !== pin.text}
				<div class="flex flex-col gap-1">
					<p class="text-label font-medium text-muted-foreground">The exact words it came from</p>

					<div
						class="text-body-sm break-words whitespace-pre-wrap text-muted-foreground"
						data-testid="memory-pin-quote"
					>
						{pin.quote}
					</div>
				</div>
			{/if}

			{#if older}
				<p class="text-body-sm text-muted-foreground" data-testid="memory-pin-older">
					This pin made room for a newer one, so the model does not read it. Put it back to use it
					again.
				</p>
			{/if}

			<div class="flex flex-wrap gap-2">
				{#if pin.msg}
					<Button
						class="max-md:min-h-11"
						data-testid="memory-pin-goto"
						onclick={() => void goToMessage(id, pin.msg ?? '')}
						size="sm"
						variant="outline">Go to message</Button
					>
				{/if}

				{#if older}
					<Button
						class="max-md:min-h-11"
						data-testid="memory-pin-restore"
						disabled={busy}
						onclick={putBack}
						size="sm">Put back in pins</Button
					>
				{:else}
					<Button
						class="max-md:min-h-11"
						data-testid="memory-pin-edit"
						onclick={() => goto(memoryLinks.pinEdit(id, pid))}
						size="sm"
						variant="outline">Edit the words</Button
					>

					<Button
						class="max-md:min-h-11"
						data-testid="memory-pin-remove"
						disabled={busy}
						onclick={remove}
						size="sm"
						variant="outline">Remove from pins</Button
					>
				{/if}
			</div>

			{#if !older}
				<div class="flex flex-col gap-3 border-t border-border pt-4" data-testid="memory-pin-keep">
					<p class="text-label font-medium text-muted-foreground">
						Keep these words past this chat
					</p>

					{#each keepRows as row (row.place)}
						{#if row.show}
							<div class="flex flex-col gap-1" data-testid={`memory-pin-keep-${row.place}-row`}>
								{#if keptIn.includes(row.place)}
									<p class="text-body-sm" data-testid={`memory-pin-keep-${row.place}-done`}>
										{row.done}
									</p>
								{:else}
									<div>
										<Button
											class="max-md:min-h-11"
											data-testid={`memory-pin-keep-${row.place}`}
											disabled={busy}
											onclick={() => keep(row.place)}
											size="sm"
											variant="outline">{row.label}</Button
										>
									</div>

									<p class="text-body-sm text-muted-foreground">{row.line}</p>
								{/if}
							</div>
						{/if}
					{/each}

					{#if keptNote}
						<p class="text-body-sm" data-testid="memory-pin-kept-note" role="status">{keptNote}</p>
					{/if}
				</div>
			{/if}
		</div>
	{/if}

	{#if message}
		<p class="text-body-sm text-destructive" data-testid="memory-pin-message" role="alert">
			{message}
		</p>
	{/if}
</MemoryFrame>
