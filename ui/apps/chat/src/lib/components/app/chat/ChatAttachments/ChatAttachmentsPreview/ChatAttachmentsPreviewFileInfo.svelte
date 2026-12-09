<script lang="ts">
	interface Props {
		displayName: string;
		fileSize: string;
	}

	let { displayName, fileSize }: Props = $props();
</script>

<div class="sticky top-0 z-20 mb-4 rounded-lg bg-popover px-4 py-2 text-center">
	<p class="font-medium text-white">{displayName}</p>

	{#if fileSize}
		<p class="text-caption text-white/60">{fileSize}</p>
	{/if}
</div>
