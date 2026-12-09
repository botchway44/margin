<script lang="ts">
	/**
	 * Keeps a scheduled run's chat current while the run is still going: every 2 s it asks the store to rebuild the run chat from the
	 * run's record (steps so far, then the answer) and re-reads it, so the tool calls appear one by one and the real answer replaces
	 * the working indicator when the run ends. It draws nothing, stops by itself when the status is final, when another chat is
	 * opened and when this view closes. Nothing is polled for a finished run.
	 */
	import { openRunChat } from '#lib/services/schedule.service.ts';
	import { conversationsStore } from '#lib/stores/index.ts';
	import { isLiveRun } from '#lib/utils/run-status.ts';

	const LIVE_REFRESH_MS = 2000;

	const run = $derived(conversationsStore.activeConversation?.scheduledRun);
	const convId = $derived(conversationsStore.activeConversation?.id);
	const live = $derived(isLiveRun(run?.status));

	$effect(() => {
		const current = run;
		const id = convId;

		if (!live || !current || !id) return;

		let stopped = false;
		let timer: ReturnType<typeof setTimeout> | undefined;

		const tick = async () => {
			try {
				await openRunChat(current.job, current.run);

				if (!stopped && conversationsStore.activeConversation?.id === id) await conversationsStore.loadConversation(id);
			} catch {
				// the store did not answer this time: the chat keeps what it has and asks again
			}

			if (!stopped) timer = setTimeout(tick, LIVE_REFRESH_MS);
		};

		timer = setTimeout(tick, LIVE_REFRESH_MS);

		return () => {
			stopped = true;
			clearTimeout(timer);
		};
	});
</script>
