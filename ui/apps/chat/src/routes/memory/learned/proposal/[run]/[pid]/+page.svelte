<script lang="ts">
	import LearnedProposal from '#lib/components/app/memory/LearnedProposal.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
	import { page } from '$app/state';
</script>

<svelte:head>
	<title>To decide - Memory - {APP_NAME}</title>
</svelte:head>

{#key `${page.params.run}/${page.params.pid}`}
	<LearnedProposal pid={page.params.pid ?? ''} run={page.params.run ?? ''} />
{/key}
