<script lang="ts" module>
	import {
		conversation,
		conversationMessages,
		MODEL_NAME,
		modelServerProps,
		routerModels,
		seedStores,
		ServerRole
	} from './fixtures';
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import ChatFormContextGauge from '#lib/components/app/chat/ChatForm/ChatFormContextGauge/ChatFormContextGauge.svelte';
	import ContextGaugeDrawer from '#lib/components/app/chat/ChatForm/ChatFormContextGauge/ContextGaugeDrawer.svelte';
	import { gaugePopup, gaugePopupClose } from '#lib/components/app/chat/ChatForm/ChatFormContextGauge/gauge-popup.svelte.ts';
	import { deviceStore } from '#lib/stores/index.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import { expect, userEvent, waitFor, within } from 'storybook/test';

	const { Story } = defineMeta({
		component: ChatFormContextGauge,
		parameters: {
			layout: 'centered'
		},
		title: 'Llama Chat/Chat/ChatForm/ChatFormContextGauge'
	});

	const N_CTX = 32768;

	// the open state is module-wide (the drawer's and the side panel's), so both are closed around each story
	function resetOpen() {
		gaugePopupClose();
		sidePanel.close();
	}

	// the open state is module-wide, so close it around each story
	function seedUsage(promptTokens: number) {
		return () => {
			resetOpen();

			const restore = seedStores({
				activeConversation: conversation,
				activeMessages: conversationMessages(promptTokens),
				modelProps: {
					[MODEL_NAME]: modelServerProps({
						default_generation_settings: { n_ctx: N_CTX }
					} as Partial<ApiLlamaCppServerProps>)
				},
				serverProps: modelServerProps(),
				serverRole: ServerRole.MODEL
			});

			return () => {
				resetOpen();
				restore();
			};
		};
	}

	function seedModelNotLoaded() {
		resetOpen();

		const restore = seedStores({
			activeConversation: conversation,
			activeMessages: conversationMessages(4000),
			models: routerModels,
			routerModels: [],
			selectedModelId: routerModels[0].id,
			serverProps: modelServerProps({ role: ServerRole.ROUTER }),
			serverRole: ServerRole.ROUTER
		});

		return () => {
			resetOpen();
			restore();
		};
	}

	// a click on the gauge opens the side panel on its Context tab (the panel itself is not part of this story)
	async function openContext({ canvasElement }: { canvasElement: HTMLElement }) {
		await userEvent.click(within(canvasElement).getByRole('button', { name: 'Context usage' }));
		// a phone opens the drawer, anything wider the side panel's Context tab
		await waitFor(() => expect((sidePanel.isOpen && sidePanel.tab === 'context') || gaugePopup.open).toBe(true));
	}
</script>

{#snippet frame()}
	<form class="relative mt-96 flex w-80 justify-end rounded-3xl border p-3">
		<ChatFormContextGauge />

		<!-- a phone opens the panel in the drawer the chat form renders -->
		{#if deviceStore.isMobile}
			<ContextGaugeDrawer />
		{/if}
	</form>
{/snippet}

<Story asChild beforeEach={seedUsage(6000)} name="Default" play={openContext}>
	{@render frame()}
</Story>

<Story asChild beforeEach={seedUsage(6000)} name="DialOnly">
	{@render frame()}
</Story>

<Story asChild beforeEach={seedUsage(27500)} name="WillCompact" play={openContext}>
	{@render frame()}
</Story>

<Story asChild beforeEach={seedUsage(31500)} name="Critical" play={openContext}>
	{@render frame()}
</Story>

<Story asChild beforeEach={seedUsage(36000)} name="OverLimit" play={openContext}>
	{@render frame()}
</Story>

<Story asChild beforeEach={seedModelNotLoaded} name="ModelNotLoaded" play={openContext}>
	{@render frame()}
</Story>
