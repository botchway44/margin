<script lang="ts">
	/**
	 * "Use your signed-in browser?" (docs/plans/browser-choice.md, slice 3): ONE question, one line, three answers. Shown by ChatMessageAgentTrace only for a card the gate made
	 * (services/browser-choice-gate.ts). The text is the app's own: only the site (its host name) comes from the call, and nothing the model or a page wrote.
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { ShieldQuestion } from '@lucide/svelte';
	import { ChatMessageActionCard } from '#lib/components/app/index.ts';
	import { ToolPermissionDecision } from '#lib/enums/index.ts';
	import { FIRST_USE_BACKGROUND, FIRST_USE_CHAT, FIRST_USE_ONCE, FIRST_USE_TITLE, firstUseLine } from '#lib/utils/browser-choice.ts';
	import { cardText } from '#lib/utils/signed-in-access.ts';

	let { host, onDecision }: { host: string; onDecision: (decision: ToolPermissionDecision) => void } = $props();
</script>

<ChatMessageActionCard icon={ShieldQuestion}>
	{#snippet message()}
		<span class="font-semibold" data-testid="signedin-use-card">{FIRST_USE_TITLE}</span>

		<span class="block text-caption text-muted-foreground break-all" data-testid="signedin-use-line">{firstUseLine(cardText(host))}</span>
	{/snippet}

	{#snippet actions()}
		<Button class="max-lg:min-h-11" data-testid="signedin-use-once" onclick={() => onDecision(ToolPermissionDecision.ONCE)} size="sm" variant="outline">
			{FIRST_USE_ONCE}
		</Button>

		<Button class="max-lg:min-h-11" data-testid="signedin-use-chat" onclick={() => onDecision(ToolPermissionDecision.ALLOW_CHAT)} size="sm" variant="outline">
			{FIRST_USE_CHAT}
		</Button>

		<Button class="max-lg:min-h-11" data-testid="signedin-use-bg" onclick={() => onDecision(ToolPermissionDecision.DENY)} size="sm" variant="outline">
			{FIRST_USE_BACKGROUND}
		</Button>
	{/snippet}
</ChatMessageActionCard>
