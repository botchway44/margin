<script lang="ts">
	import SummaryModel from '#lib/components/app/models/installed/SummaryModel.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
</script>

<svelte:head>
	<title>Summary model - {APP_NAME}</title>
</svelte:head>

<SummaryModel />
