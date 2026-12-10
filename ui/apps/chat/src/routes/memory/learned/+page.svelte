<script lang="ts">
	import LearnedPage from '#lib/components/app/memory/LearnedPage.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
</script>

<svelte:head>
	<title>Learned from your chats - Memory - {APP_NAME}</title>
</svelte:head>

<LearnedPage />
