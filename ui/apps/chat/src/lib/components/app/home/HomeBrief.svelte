<script lang="ts">
	/** The top of Home: a time-of-day greeting, one line with the live counts as emphasised words, and how old the data is, with a refresh. */
	import * as Tooltip from '@ggml-org/llama-ui/ui/tooltip';
	import Hint from '#lib/components/app/misc/Hint.svelte';
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import { briefLine, type CatchupNotice, type CatchupPill, greetingFor } from '#lib/utils/home-brief.ts';
	import ArrowsClockwiseIcon from 'phosphor-svelte/lib/ArrowsClockwiseIcon';
	
	interface Props {
		/** urgent updates waiting in Needs you */
		needs?: number;
		todos: number;
		topics: number;
		/** false until the first answer from the store: the line is a skeleton, not a wrong zero */
		loaded: boolean;
		/** the store did not answer: no line at all (a zero would be a lie), the page shows the error under it */
		failed?: boolean;
		/** the refresh button's text: how old the last real catch-up is, or "Checking..." while it runs */
		pill: CatchupPill;
		/** Catch me up needs the person, or did not work: one plain line with one way forward */
		notice: CatchupNotice | null;
		onrefresh: () => void;
		onapprove: () => void;
		onopenrun: (runId: string) => void;
	}

	let { failed = false, loaded, needs = 0, notice, onapprove, onopenrun, onrefresh, pill, todos, topics }: Props = $props();

	const parts = $derived(briefLine(todos, topics, needs));
</script>

<header class="flex flex-wrap items-end justify-between gap-x-6 gap-y-4" data-testid="home-header">
	<div class="min-w-0">
		<h1 class="font-serif text-display font-normal tracking-tight" data-testid="home-greeting">{greetingFor(new Date().getHours())}</h1>

		<p class="mt-2 text-title font-normal text-muted-foreground" data-testid="home-brief">
			{#if failed}
				&nbsp;
			{:else if !loaded}
				<SkeletonBlock class="inline-block h-5 w-64 max-w-full align-middle" />

				<SkeletonBlock class="mt-1 hidden h-6 w-40 max-sm:block" />
			{:else}
				{#each parts as part, i (i)}{#if part.strong}<strong class="font-medium text-primary" data-testid={part.text.includes('urgent') ? 'brief-needs' : part.text.includes('topic') ? 'brief-topics' : 'brief-todos'}>{part.text}</strong>{:else}{part.text}{/if}{/each}
			{/if}
		</p>
	</div>

	<button class="flex min-h-11 min-w-11 items-center gap-1.5 rounded-full bg-muted/60 px-4 text-caption text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:bg-muted focus-visible:outline-none lg:min-h-9" data-testid="home-refresh" onclick={onrefresh} type="button">
		<span class="min-w-36 text-center" data-testid="home-updated">{pill.text}</span>

		<ArrowsClockwiseIcon aria-label="Refresh" class={pill.state === 'checking' ? 'animate-spin motion-reduce:animate-none' : ''} size={14} />
	</button>
</header>

{#if notice}
	<p class="-mt-6 flex flex-wrap items-center gap-x-3 gap-y-2 text-body-sm text-muted-foreground" data-kind={notice.kind} data-testid="catchup-notice">
		<Hint class="rounded-full bg-muted px-3 py-1" testid="catchup-notice-text" text={notice.kind === 'waiting' ? 'Catch me up is waiting for your OK before it can run.' : notice.kind === 'failed' ? 'The last Catch me up run failed. Nothing was changed.' : notice.text}>{notice.text}</Hint>

		{#if notice.kind === 'waiting'}
			<Tooltip.Root>
				<Tooltip.Trigger class="min-h-11 rounded-full bg-primary px-4 text-caption text-primary-foreground transition-colors hover:bg-primary/85 focus-visible:bg-primary/85 focus-visible:outline-none lg:min-h-9" data-testid="catchup-approve" onclick={onapprove} type="button">Review and approve</Tooltip.Trigger>

				<Tooltip.Content class="z-9999"><span>Opens Catch me up so you can read what it will do, then approve it</span></Tooltip.Content>
			</Tooltip.Root>
		{:else if notice.kind === 'failed' && notice.retry}
			<Tooltip.Root>
				<Tooltip.Trigger class="min-h-11 rounded-full bg-primary px-4 text-caption text-primary-foreground transition-colors hover:bg-primary/85 focus-visible:bg-primary/85 focus-visible:outline-none lg:min-h-9" data-testid="catchup-retry" onclick={onrefresh} type="button">Try again</Tooltip.Trigger>

				<Tooltip.Content class="z-9999"><span>The chat model answers again. This runs Catch me up, which you already approved.</span></Tooltip.Content>
			</Tooltip.Root>
		{/if}

		{#if notice.kind === 'failed' && notice.runId}
			<Tooltip.Root>
				<Tooltip.Trigger class="min-h-11 rounded-md px-2 underline underline-offset-4 transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:bg-muted/60 focus-visible:outline-none lg:min-h-9" data-testid="catchup-open-run" onclick={() => onopenrun(notice.runId ?? '')} type="button">See what happened</Tooltip.Trigger>

				<Tooltip.Content class="z-9999"><span>Opens the chat of the run that failed</span></Tooltip.Content>
			</Tooltip.Root>
		{/if}
	</p>
{/if}
