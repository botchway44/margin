<script lang="ts">
	/**
	 * The line above the message box while "Allow for this chat" is on for the open chat on the card "Use your signed-in browser?": it says so and has Ask again, which ends the grant
	 * (the same shape as BoardRemovalsLine). A status region, so a screen reader hears it appear.
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { connectorPermissions } from '#lib/stores/connector-permissions.svelte.ts';
	import { signedInFirstUse } from '#lib/stores/signed-in-first-use.svelte.ts';
	import { FIRST_USE_ASK_AGAIN, FIRST_USE_ON_LINE } from '#lib/utils/browser-choice.ts';

	let { chat }: { chat: string | undefined } = $props();

	const on = $derived(chat !== undefined && signedInFirstUse.allowed(chat, connectorPermissions.changesEpoch));
</script>

{#if on && chat}
	<div
		class="matte-float pointer-events-auto mx-auto mb-2 flex w-full max-w-3xl flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-3 py-1 text-body-sm"
		data-testid="signedin-use-line-on"
		role="status"
	>
		<span data-testid="signedin-use-on">{FIRST_USE_ON_LINE}</span>

		<Button
			aria-label="Ask again before using your signed-in browser"
			class="min-h-11 md:min-h-8"
			data-testid="signedin-use-ask-again"
			onclick={() => signedInFirstUse.revoke(chat)}
			size="sm"
			variant="ghost">{FIRST_USE_ASK_AGAIN}</Button
		>
	</div>
{/if}
