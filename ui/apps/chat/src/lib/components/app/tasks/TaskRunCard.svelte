<script lang="ts">
	/**
	 * Above the composer of a scheduled run's chat, when that run handed the person a task: what it asks, and how to deal
	 * with it. For a question the answer is the next message sent in this chat. Margin's own colors, no alert styling.
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { conversationsStore } from '#lib/stores/index.ts';
	import { runTaskStore } from '#lib/stores/run-task.svelte.ts';
	import { onDestroy } from 'svelte';

	const conversation = $derived(conversationsStore.activeConversation);
	const ref = $derived(conversation?.scheduledRun ? { job: conversation.scheduledRun.job, run: conversation.scheduledRun.run } : conversation?.taskId ? { taskId: conversation.taskId } : undefined);
	const task = $derived(runTaskStore.task);
	let all = $state(false);
	let timer: ReturnType<typeof setInterval> | undefined;

	$effect(() => {
		const current = ref;

		clearInterval(timer);
		all = false;
		void runTaskStore.refresh(current);

		if (current) timer = setInterval(() => void runTaskStore.refresh(current), 10_000);
	});
	onDestroy(() => clearInterval(timer));
</script>

{#if task}
	<section class="pointer-events-auto mx-auto mb-2 w-full max-w-3xl rounded-xl border border-border bg-muted/60 p-3" data-testid="task-card">
		<p class="text-body-sm font-medium" data-testid="task-card-title">{task.status === 'input' ? 'This task needs your input' : 'This task is ready for your review'}</p>

		<p class="mt-0.5 text-caption text-muted-foreground">{task.title}</p>

		<p class="mt-1 whitespace-pre-wrap break-words text-body-sm {all ? '' : 'line-clamp-2'}" data-testid="task-card-question">{task.note}</p>

		<div class="mt-2 flex flex-wrap items-center gap-2">
			{#if task.note.length > 110 || task.note.includes('\n')}
				<Button class="min-h-11 sm:min-h-0" onclick={() => (all = !all)} size="sm" variant="ghost">{all ? 'Show less' : 'Show all'}</Button>
			{/if}

			{#if task.status === 'input'}
				<span class="text-caption text-muted-foreground">Reply below to answer.</span>
			{:else if runTaskStore.sendBackNext}
				<span class="text-caption text-muted-foreground" data-testid="task-card-sendback-hint">Your next message goes back as changes.</span>
			{/if}

			<span class="flex-1"></span>

			{#if task.status === 'review'}
				<Button aria-pressed={runTaskStore.sendBackNext} class="min-h-11 sm:min-h-0" data-testid="task-card-sendback" onclick={() => (runTaskStore.sendBackNext = !runTaskStore.sendBackNext)} size="sm" variant={runTaskStore.sendBackNext ? 'default' : 'outline'}>Send my next message back as changes</Button>
			{/if}

			<Button class="min-h-11 sm:min-h-0" data-testid="task-card-done" onclick={() => runTaskStore.done()} size="sm" variant="secondary">{task.status === 'review' ? 'Looks good: close it' : 'Mark as done'}</Button>

			<Button class="min-h-11 sm:min-h-0" data-testid="task-card-dismiss" onclick={() => runTaskStore.dismiss()} size="sm" variant="ghost">Dismiss</Button>
		</div>

		{#if runTaskStore.error}<p class="mt-1 text-caption text-destructive">{runTaskStore.error}</p>{/if}
	</section>
{/if}
