<script lang="ts">
	import { ServerStatus } from '#lib/components/app/index.ts';
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import { fade } from 'svelte/transition';

	interface Props {
		class?: string;
	}

	let { class: className = '' }: Props = $props();
</script>

<!-- the chat screen's shape as skeletons (a greeting, the form) while the model server answers, with its one status line under them -->
<div aria-busy="true" class="flex h-full items-center justify-center px-4 {className}" data-testid="server-loading">
	<div in:fade={{ duration: 300 }} class="flex w-full max-w-3xl flex-col items-center gap-6">
		<SkeletonBlock class="h-10 w-72 max-w-full" />

		<SkeletonBlock class="h-28 w-full rounded-3xl" />

		<ServerStatus class="justify-center" />
	</div>
</div>
