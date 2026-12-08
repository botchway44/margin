<script lang="ts">
	/** One topic to catch up on: a small icon in a circle, a bold title, a short clamped summary and one count chip. The whole card opens it. */
	import type { Topic, TopicIconName } from '#lib/utils/home-brief.ts';
	import { topicIcon } from '#lib/utils/home-brief.ts';
	import Hint from '#lib/components/app/misc/Hint.svelte';
	import { ROW_AFFORDANCE_CLASS } from '#lib/constants/css-classes.constants.ts';
	import BellIcon from 'phosphor-svelte/lib/BellIcon';
	import CaretRightIcon from 'phosphor-svelte/lib/CaretRightIcon';
	import NewspaperIcon from 'phosphor-svelte/lib/NewspaperIcon';
	import WarningIcon from 'phosphor-svelte/lib/WarningIcon';

	interface Props {
		topic: Topic;
		onopen: () => void;
	}

	let { onopen, topic }: Props = $props();

	const icons = { alert: BellIcon, report: NewspaperIcon, warning: WarningIcon };
	const Icon = $derived(icons[topicIcon(topic.latest.kind) satisfies TopicIconName]);
</script>

<button class="group/row flex h-full min-h-40 min-w-0 flex-col items-start gap-3 rounded-2xl bg-muted/40 p-5 text-left transition-colors hover:bg-muted/70 focus-visible:bg-muted/70 focus-visible:outline-none" data-testid="topic-card" onclick={onopen} type="button">
	<span class="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted {topic.latest.kind === 'problem' ? 'text-destructive' : 'text-foreground'}"><Icon size={18} /></span>

	<span class="text-body font-semibold">{topic.title}</span>

	<span class="line-clamp-3 text-body-sm text-muted-foreground">{topic.summary}</span>

	<span class="mt-auto flex w-full items-center justify-between gap-2"><Hint class="rounded-full bg-muted px-2.5 py-0.5 text-caption text-muted-foreground" testid="topic-count" text="{topic.unread} unread {topic.unread === 1 ? 'update' : 'updates'}: opening it marks them read">{topic.unread} new</Hint><CaretRightIcon aria-hidden="true" class={ROW_AFFORDANCE_CLASS} data-testid="row-affordance" size={14} /></span>
</button>
