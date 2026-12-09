<script lang="ts">
	import { Trash2 } from '@lucide/svelte';
	import { DialogConfirmation } from '#lib/components/app/index.ts';

	import { jobsMadeBy } from '#lib/services/schedule.service.ts';
	import { jobsKeptText } from '#lib/utils/jobs-kept.ts';

	interface Props {
		/** The chat being deleted: when it made scheduled jobs, the dialog says they are kept. */
		conversationId?: string | null;
		open: boolean;
		onConfirm: () => void;
		onCancel: () => void;
	}

	let { conversationId = null, onCancel, onConfirm, open = $bindable() }: Props = $props();
	let jobs = $state(0);

	$effect(() => {
		const id = conversationId;

		jobs = 0;

		if (open && id) void jobsMadeBy([id]).then((count) => { if (conversationId === id) jobs = count; });
	});
</script>

<DialogConfirmation
	bind:open
	cancelText="Cancel"
	confirmText="Delete"
	description={`Are you sure you want to delete this conversation? This action cannot be undone and will permanently remove all messages in this conversation.${jobsKeptText(jobs, 1)}`}
	icon={Trash2}
	{onCancel}
	{onConfirm}
	title="Delete Conversation"
	variant="destructive"
/>
