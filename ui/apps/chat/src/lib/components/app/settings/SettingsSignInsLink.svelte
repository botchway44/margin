<script lang="ts">
	/** A row in Settings that opens the Browser sign-ins page (the sign-ins live on their own page, not in Settings). Only the desktop app has that browser. */
	import { ROUTES } from '#lib/constants/index.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { resolve } from '$app/paths';
	import CaretRightIcon from 'phosphor-svelte/lib/CaretRightIcon';
	import KeyIcon from 'phosphor-svelte/lib/KeyIcon';

	const desktop = typeof window !== 'undefined' && Boolean(window.desktop?.browser);
</script>

{#if desktop}
	<a
		class="flex min-h-11 items-center gap-3 rounded-lg bg-muted/50 px-3 py-2 text-body-sm hover:bg-muted"
		data-testid="settings-signins-row"
		href={resolve(ROUTES.SIGNINS)}
		onclick={(event) => {
			event.preventDefault();
			void goto(resolve(ROUTES.SIGNINS));
		}}
	>
		<KeyIcon size={18} />

		<span class="min-w-0 flex-1">
			<span class="block font-medium">Browser sign-ins</span>

			<span class="block text-caption text-muted-foreground"
				>Sites you signed in to in the Browser tab, and signing out of them.</span
			>
		</span>

		<CaretRightIcon aria-hidden="true" size={14} />
	</a>
{/if}
