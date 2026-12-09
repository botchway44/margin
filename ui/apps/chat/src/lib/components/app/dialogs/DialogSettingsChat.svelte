<script lang="ts">
	import * as AlertDialog from '@ggml-org/llama-ui/ui/alert-dialog';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import * as Dialog from '@ggml-org/llama-ui/ui/dialog';
	import { Settings, X } from '@lucide/svelte';
	import { SettingsChat } from '#lib/components/app/settings/index.ts';
	import { DIALOG_CLOSE_CLASS } from '@ggml-org/llama-ui';
	import { deviceStore, settingsStore } from '#lib/stores/index.ts';
	import { settingsDraft } from '#lib/stores/settings-draft.svelte.ts';
	import { saveDraft } from '#lib/stores/settings-save-live.svelte.ts';
	import { afterNavigate } from '$app/navigation';

	interface Props {
		open?: boolean;
		onOpenChange?: (open: boolean) => void;
		initialSection?: string;
	}

	let { initialSection, onOpenChange, open = $bindable(false) }: Props = $props();

	// a row in here can open a page of its own (Browser sign-ins): the dialog must not stay over it
	afterNavigate(() => close());

	let askBeforeClosing = $state(false);

	function close() {
		open = false;
		onOpenChange?.(false);
	}

	// leaving with an unsaved edit (system message, API key...) asks first: Save, Discard or keep editing
	function handleOpenChange(value: boolean) {
		if (!value && settingsDraft.dirty(settingsStore.config).length > 0) {
			askBeforeClosing = true;

			return;
		}

		open = value;
		onOpenChange?.(value);
	}

	async function saveAndClose() {
		if (await saveDraft()) {
			askBeforeClosing = false;
			close();
		} else {
			// refused (invalid JSON...) or not kept: stay in Settings, where the reason is shown
			askBeforeClosing = false;
		}
	}

	function discardAndClose() {
		settingsDraft.discard();
		askBeforeClosing = false;
		close();
	}
</script>

<Dialog.Root onOpenChange={handleOpenChange} {open}>
	<Dialog.Content
		class="md:h-[calc(100vh-4rem)]! md:max-h-240! md:w-[calc(100vw-4rem)]! md:max-w-6xl! flex flex-col p-0 md:p-6 gap-0"
		onOpenAutoFocus={(event) => deviceStore.isMobile && event.preventDefault()}
	>
		<Dialog.Header class="md:p-0 p-4 [&_[data-slot=dialog-title]]:pr-12" showCloseButton={false}>
			<Dialog.Title class="flex items-center gap-2">
				<Settings class="size-icon-lg" />

				<span>Settings</span>
			</Dialog.Title>

			<!-- the body is flush with the dialog, so the corner close needs its own inset -->
			<Dialog.Close
				class="{DIALOG_CLOSE_CLASS} md:-top-2 md:-right-2"
			>
				<X />

				<span class="sr-only">Close</span>
			</Dialog.Close>
		</Dialog.Header>

		<SettingsChat {initialSection} onSectionChange={() => {}} />
	</Dialog.Content>
</Dialog.Root>

<AlertDialog.Root bind:open={askBeforeClosing}>
	<AlertDialog.Content data-testid="settings-unsaved-dialog">
		<AlertDialog.Header>
			<AlertDialog.Title>Save your changes?</AlertDialog.Title>

			<AlertDialog.Description>
				Some settings are not saved yet. Save them, throw them away, or keep editing.
			</AlertDialog.Description>
		</AlertDialog.Header>

		<AlertDialog.Footer>
			<AlertDialog.Cancel>Keep editing</AlertDialog.Cancel>

			<Button onclick={discardAndClose} variant="outline">Discard</Button>

			<Button onclick={() => void saveAndClose()}>Save</Button>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
