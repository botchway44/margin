<script lang="ts">
	import * as Dialog from '@ggml-org/llama-ui/ui/dialog';
	import { Settings, X } from '@lucide/svelte';
	import { SettingsChat } from '#lib/components/app/settings/index.ts';
	import { DIALOG_CLOSE_CLASS } from '@ggml-org/llama-ui';
	import { deviceStore } from '#lib/stores/index.ts';
	import { afterNavigate } from '$app/navigation';

	interface Props {
		open?: boolean;
		onOpenChange?: (open: boolean) => void;
		initialSection?: string;
	}

	let { initialSection, onOpenChange, open = $bindable(false) }: Props = $props();

	// a row in here can open a page of its own (Browser sign-ins): the dialog must not stay over it
	afterNavigate(() => handleOpenChange(false));

	function handleOpenChange(value: boolean) {
		open = value;
		onOpenChange?.(value);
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

		<SettingsChat {initialSection} onClose={() => (open = false)} onSectionChange={() => {}} />
	</Dialog.Content>
</Dialog.Root>
