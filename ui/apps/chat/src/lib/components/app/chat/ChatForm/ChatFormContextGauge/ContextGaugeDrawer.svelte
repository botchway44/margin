<script lang="ts">
	import { gaugePopup } from './gauge-popup.svelte';
	import * as Drawer from '@ggml-org/llama-ui/ui/drawer';
	import ContextView from '#lib/components/app/context/ContextView.svelte';
</script>

<!-- a phone shows the context view in a drawer from the screen's bottom; wider screens open the side panel's Context tab -->
<Drawer.Root bind:open={gaugePopup.open}>
	<Drawer.Content>
		<Drawer.Header>
			<Drawer.Title>Context</Drawer.Title>

			<Drawer.Description class="sr-only">
				What is in the next prompt, and how full the context window is
			</Drawer.Description>
		</Drawer.Header>

		<div class="max-h-[70dvh] overflow-y-auto" data-testid="context-drawer">
			<ContextView inDrawer />
		</div>
	</Drawer.Content>
</Drawer.Root>
