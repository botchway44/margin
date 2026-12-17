<script lang="ts">
	/**
	 * Home's one-time note after the upgrade that added "This is my own Mac" (board C-422, docs/plans/local-access.md D2): the switches are ON by default for this build, so the
	 * person is told once, with a way to Settings > Tools. Closing it or opening Settings sets `ownMacNoteSeen` for good (the app's settings file, never the browser).
	 * It shows only while a switch is on: with every switch off there is nothing to say.
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { OWN_MAC_SWITCHES, OWN_MAC_TEXT, ROUTES, SETTINGS_KEYS } from '#lib/constants/index.ts';
	import { settingsStore } from '#lib/stores/settings/index.svelte.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { resolve } from '$app/paths';
	import XIcon from 'phosphor-svelte/lib/XIcon';

	const anyOn = $derived(
		OWN_MAC_SWITCHES.some((entry) => settingsStore.config[entry.key] === true)
	);
	const show = $derived(
		settingsStore.isInitialized &&
			settingsStore.config[SETTINGS_KEYS.OWN_MAC_NOTE_SEEN] !== true &&
			anyOn
	);

	function dismiss() {
		settingsStore.updateConfig(SETTINGS_KEYS.OWN_MAC_NOTE_SEEN, true);
	}

	function openSettings() {
		dismiss();
		void goto(`${resolve(ROUTES.SETTINGS)}?section=${OWN_MAC_TEXT.SECTION}`);
	}
</script>

{#if show}
	<div
		class="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-muted px-4 py-2 text-body-sm"
		data-testid="own-mac-note"
		role="status"
	>
		<span class="min-w-0 flex-1 basis-60">{OWN_MAC_TEXT.NOTE} {OWN_MAC_TEXT.NOTE_SETTINGS}.</span>

		<Button
			class="max-lg:min-h-11"
			data-testid="own-mac-note-open"
			onclick={openSettings}
			size="sm"
			variant="secondary">Settings</Button
		>

		<button
			aria-label="Close this note"
			class="flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground lg:size-9"
			data-testid="own-mac-note-close"
			onclick={dismiss}
			type="button"><XIcon size={16} /></button
		>
	</div>
{/if}
