<script lang="ts">
	/** In a scheduled run's chat: the chat that made the job, read from the job itself (so a deleted chat shows as deleted, never a stale name). */
	import ParentChatLink from './ParentChatLink.svelte';
	import { getJob } from '#lib/services/schedule.service.ts';
	import type { JobRow } from '#lib/utils/schedule-tool.ts';

	let { job }: { job: string } = $props();
	let found = $state<JobRow | null>(null);

	$effect(() => {
		const id = job;

		getJob(id).then((row) => (found = row), () => (found = null));
	});
</script>

<ParentChatLink class="text-caption text-muted-foreground" parent={found?.parent} prefix="Scheduled from" project={found?.parentProject} title={found?.parentTitle} />
