<script lang="ts">
	import LearnedLines from '#lib/components/app/memory/LearnedLines.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
</script>

<svelte:head>
	<title>What Margin knows about you - Memory - {APP_NAME}</title>
</svelte:head>

<LearnedLines />
