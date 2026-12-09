<script lang="ts">
	import SignInsList from '#lib/components/app/signins/SignInsList.svelte';
	import { APP_NAME } from '#lib/constants/index.ts';
</script>

<svelte:head>
	<title>Browser sign-ins - {APP_NAME}</title>
</svelte:head>

<SignInsList />
