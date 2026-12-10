<script lang="ts">
	import LearnedLine from '#lib/components/app/memory/LearnedLine.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
	import { page } from '$app/state';
</script>

<svelte:head>
	<title>One line - Memory - {APP_NAME}</title>
</svelte:head>

{#key page.params.id}
	<LearnedLine id={page.params.id ?? ''} />
{/key}
