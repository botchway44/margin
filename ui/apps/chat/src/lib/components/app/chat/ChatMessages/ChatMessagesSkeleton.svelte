<script lang="ts">
	/** The messages of a chat that is being opened, as skeletons in the same column as the real ones: a question, an answer, a question. */
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import SkeletonText from '#lib/components/app/misc/SkeletonText.svelte';
</script>

<div aria-busy="true" class="chat-messages" data-testid="chat-opening">
	<div class="mx-auto mt-4 flex w-full max-w-3xl flex-col gap-8">
		<div class="flex justify-end"><SkeletonBlock class="h-12 w-2/3 rounded-3xl md:w-1/2" /></div>

		<SkeletonText lineClass="h-5" lines={4} />

		<div class="flex justify-end"><SkeletonBlock class="h-12 w-1/2 rounded-3xl md:w-1/3" /></div>

		<SkeletonText lineClass="h-5" lines={3} />
	</div>
</div>
