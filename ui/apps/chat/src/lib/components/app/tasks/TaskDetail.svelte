<script lang="ts">
	import { describeError } from '#lib/services/store-error.ts';
	/**
	 * One task on its own page: the full text and the buttons for it. This is where a task with no run chat is answered,
	 * closed or sent back (Home only lists tasks; a click opens this page or the chat of the run that made the task).
	 */
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { ROUTES } from '#lib/constants/index.ts';
	import { openTask } from '#lib/services/task-nav.ts';
	import { answerTask, doInBackground, listTasks, removeTask, setTask } from '#lib/services/tasks.service.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { when } from '#lib/utils/schedule-tool.ts';
	import type { TaskRow } from '#lib/utils/task-tool.ts';
	import ArrowLeftIcon from 'phosphor-svelte/lib/ArrowLeftIcon';
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';

	let { id }: { id: string } = $props();

	let task = $state<TaskRow | null>(null);
	let loaded = $state(false);
	let failed = $state(false);
	let text = $state('');
	let sendingBack = $state(false);
	let busy = $state(false);
	let note = $state('');
	/** why the chat of this task could not be opened (set by openTask), shown on top with a way on */
	const openError = typeof location === 'undefined' ? '' : (new URLSearchParams(location.hash.split('?')[1] ?? '').get('error') ?? '');

	const STATUS: Record<TaskRow['status'], string> = { doing: 'Working on it', done: 'Done', input: 'Needs your input', review: 'Ready for your review', todo: 'To do' };

	async function load() {
		try {
			task = (await listTasks()).find((t) => t.id === id) ?? null;
			failed = false;
		} catch {
			failed = true;
		} finally {
			loaded = true;
		}
	}

	onMount(() => void load());

	const home = () => goto(resolve(ROUTES.HOME));

	/** Runs one change, then reloads the task; `leave` goes back to Home (closed or deleted tasks have nothing more to show). */
	async function act(work: () => Promise<unknown>, leave = false) {
		busy = true;
		note = '';
		try {
			await work();

			if (leave) return void (await home());

			text = '';
			sendingBack = false;
			await load();
		} catch (error) {
			note = describeError(error);
		} finally {
			busy = false;
		}
	}
</script>

<div class="mx-auto flex w-full max-w-2xl flex-col gap-5 px-4 pb-12 pt-(--page-top) md:px-8 md:pt-8" data-testid="task-page">
	<button class="flex min-h-11 w-fit items-center gap-1.5 text-body-sm text-muted-foreground hover:text-foreground md:min-h-0" onclick={home} type="button"><ArrowLeftIcon size={14} /> Home</button>

	{#if openError}
		<p class="rounded-lg border border-border bg-muted p-3 text-body-sm" data-testid="task-open-error">
			Could not open the chat: {openError}.
			{#if task?.fromJob}<a class="underline underline-offset-2" data-testid="task-job-link" href={`${resolve(ROUTES.SCHEDULED)}/${task.fromJob}`}>Open the job's page</a>{/if}
		</p>
	{/if}

	{#if !loaded}
		<div class="flex flex-col gap-3" data-testid="task-loading">
			<SkeletonBlock class="h-8 w-2/3" />

			<SkeletonBlock class="h-4 w-1/3" />

			<SkeletonBlock class="h-24 w-full" />
		</div>
	{:else if failed}
		<p class="text-body-sm text-muted-foreground" data-testid="task-error">Can't reach the chat store. <button class="underline underline-offset-2" onclick={load} type="button">Retry</button></p>
	{:else if !task}
		<p class="text-body-sm text-muted-foreground" data-testid="task-missing">This task is gone.</p>
	{:else}
		<div>
			<h1 class="font-serif text-display font-normal tracking-tight break-words" data-testid="task-title">{task.title}</h1>

			<p class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-muted-foreground">
				<span class="rounded-full bg-muted px-2 py-0.5" data-testid="task-status">{STATUS[task.status]}</span>

				<span>Updated {when(task.updated)}{task.source ? ` · from ${task.source}` : ''}</span>
			</p>
		</div>

		{#if task.note}
			<p class="rounded-lg bg-muted p-3 text-body-sm break-words whitespace-pre-wrap" data-testid="task-note">{task.note}</p>
		{/if}

		{#if task.details}<p class="text-body-sm break-words whitespace-pre-wrap">{task.details}</p>{/if}

		{#if task.log.length}
			<ul class="flex flex-col gap-1 text-caption text-muted-foreground">
				{#each task.log.slice(-3) as entry (entry.t)}
					<li class="break-words">{entry.who === 'person' ? 'You' : 'I'} said: {entry.text}</li>
				{/each}
			</ul>
		{/if}

		{#if task.status === 'input'}
			<div class="flex flex-col gap-2">
				<textarea bind:value={text} class="w-full rounded-lg border bg-background p-2 text-body-sm" data-testid="task-answer" placeholder="Your answer" rows="3"></textarea>

				<Button class="min-h-11 w-fit sm:min-h-0" data-testid="task-send-answer" disabled={busy || !text.trim()} onclick={() => act(() => answerTask(task!.id, text))}>Send answer</Button>
			</div>
		{:else if task.status === 'review'}
			{#if sendingBack}
				<div class="flex flex-col gap-2">
					<textarea bind:value={text} class="w-full rounded-lg border bg-background p-2 text-body-sm" placeholder="What should be changed?" rows="3"></textarea>

					<div class="flex flex-wrap gap-2">
						<Button class="min-h-11 sm:min-h-0" disabled={busy || !text.trim()} onclick={() => act(() => setTask(task!.id, { comment: text, status: 'todo' }))}>Send back</Button>

						<Button class="min-h-11 sm:min-h-0" onclick={() => (sendingBack = false)} variant="ghost">Cancel</Button>
					</div>
				</div>
			{:else}
				<div class="flex flex-wrap gap-2">
					<Button class="min-h-11 sm:min-h-0" disabled={busy} onclick={() => act(() => setTask(task!.id, { status: 'done' }), true)}>Looks good: close it</Button>

					<Button class="min-h-11 sm:min-h-0" disabled={busy} onclick={() => (sendingBack = true)} variant="secondary">Send back...</Button>
				</div>
			{/if}
		{:else if task.status === 'todo'}
			<div class="flex flex-wrap gap-2">
				<Button class="min-h-11 sm:min-h-0" disabled={busy} onclick={() => act(() => doInBackground(task!.id).then((r) => void (note = r.message)))}>Do it in the background</Button>

				<Button class="min-h-11 sm:min-h-0" disabled={busy} onclick={() => act(() => setTask(task!.id, { status: 'done' }), true)} variant="secondary">Close</Button>
			</div>
		{:else if task.status === 'doing'}
			<div class="flex flex-wrap gap-2">
				<Button class="min-h-11 sm:min-h-0" disabled={busy} onclick={() => act(() => setTask(task!.id, { status: 'done' }), true)} variant="secondary">Close</Button>
			</div>
		{/if}

		<div class="flex flex-wrap gap-2">
			{#if task.fromJob}
				<Button class="min-h-11 sm:min-h-0" onclick={() => openTask(task!)} variant="outline">Open the chat of the run</Button>
			{/if}

			{#if !task.job}
				<Button class="min-h-11 sm:min-h-0" disabled={busy} onclick={() => act(() => removeTask(task!.id), true)} variant="ghost">Delete</Button>
			{/if}
		</div>

		{#if note}<p class="text-caption text-muted-foreground" data-testid="task-note-line">{note}</p>{/if}
	{/if}
</div>
