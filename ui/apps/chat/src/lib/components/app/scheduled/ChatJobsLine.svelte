<script lang="ts">
	/**
	 * Above a chat's composer: "Scheduled from this chat (N)" when the chat made scheduled jobs. One job opens its page; several open the
	 * Scheduled list filtered to this chat. Nothing is shown for a chat with no jobs, and not in a run chat (it links to its parent instead).
	 */
	import { ROUTES } from '#lib/constants/index.ts';
	import { jobsOfChat } from '#lib/services/schedule.service.ts';
	import { conversationsStore } from '#lib/stores/index.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { resolve } from '$app/paths';
	import { onDestroy } from 'svelte';

	const conversation = $derived(conversationsStore.activeConversation);
	const chatId = $derived(conversation && !conversation.scheduledRun && !conversation.taskId ? conversation.id : null);
	let ids = $state<string[]>([]);
	let timer: ReturnType<typeof setInterval> | undefined;

	$effect(() => {
		const id = chatId;

		clearInterval(timer);
		ids = [];

		if (!id) return;

		const refresh = () => jobsOfChat(id).then((jobs) => { if (chatId === id) ids = jobs.map((job) => job.id); }, () => {});

		void refresh();
		timer = setInterval(() => void refresh(), 10_000);
	});
	onDestroy(() => clearInterval(timer));

	function open(event: MouseEvent) {
		event.preventDefault();

		const base = resolve(ROUTES.SCHEDULED);

		void goto(ids.length === 1 ? `${base}/${ids[0]}` : `${base}?chat=${encodeURIComponent(chatId ?? '')}`);
	}
</script>

{#if chatId && ids.length > 0}
	<p class="pointer-events-auto mx-auto mb-1 w-full max-w-3xl px-2 text-caption text-muted-foreground" data-count={ids.length} data-testid="chat-jobs-line">
		<a class="inline-flex min-h-11 items-center underline underline-offset-2 sm:min-h-0" data-testid="chat-jobs-link" href={resolve(ROUTES.SCHEDULED)} onclick={open}>Scheduled from this chat ({ids.length})</a>
	</p>
{/if}
