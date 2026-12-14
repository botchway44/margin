<script lang="ts">
	/**
	 * The model button of the chat form (and of a message): it names the model Margin is chatting with, and a click opens Models (/models), where the
	 * installed models are listed. Margin runs one chat model at a time through llama-server, so there is nothing to pick from in a menu here.
	 * It is a real button with focus and hover, never a label that only looks clickable.
	 */
	import ModelsSelectorTriggerIcon from './ModelsSelectorTriggerIcon.svelte';
	import { ChatFormActionReasoning, ModelId } from '#lib/components/app/index.ts';
	import { ROUTES, SETTINGS_KEYS } from '#lib/constants/index.ts';
	import { useChatFormModel } from '#lib/hooks/use-chat-form-model.svelte.ts';
	import { deviceStore, modelsStore, settingsStore } from '#lib/stores/index.ts';
	import type { ModelOption } from '#lib/types/models.js';
	import { nameOf } from '#lib/utils/model-names.ts';
	import { goto } from '#lib/utils/navigation.ts';
	import { resolve } from '$app/paths';
	import { Loader2 } from '@lucide/svelte';

	interface Props {
		/** Model to show, when the caller owns it, e.g. the model of one message. */
		currentModel?: string | null;
		disabled?: boolean;
		forceForegroundText?: boolean;
		/** The chat's reasoning effort button next to the model. */
		showReasoning?: boolean;
	}

	let { currentModel = null, disabled = false, forceForegroundText = false, showReasoning = false }: Props = $props();

	// one setting for every model id in the selector; a phone, where the selector is narrow, drops the org too unless its own setting keeps it
	const showOrgName = $derived((settingsStore.config[SETTINGS_KEYS.SHOW_MODEL_ORG_NAME] ?? true) && (!deviceStore.isMobile || settingsStore.config[SETTINGS_KEYS.SHOW_MODEL_ORG_NAME_ON_MOBILE] === true));

	const formModel = useChatFormModel();

	// the server's own model first, then the caller's, then the conversation's
	const shown = $derived(modelsStore.singleModelName || currentModel || formModel.conversationModel);
	const option = $derived<ModelOption | null>(shown ? { capabilities: [], id: modelsStore.singleModelName ? 'current' : 'offline-current', model: shown, name: nameOf(shown) } : null);

	/** Opens Models (also what the model-picker shortcut does). */
	export function open() {
		void goto(resolve(ROUTES.MODELS));
	}
</script>

<button
	aria-label="Models: {option?.name ?? 'no model yet'}. Open the Models page."
	class="inline-flex cursor-pointer items-center gap-1.5 rounded-sm bg-background px-1.5 py-1 text-caption text-foreground shadow-(--elevation-key) transition hover:bg-muted-foreground/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 max-lg:min-h-11 max-md:px-2.25 max-md:text-body-sm dark:bg-muted-foreground/15 {forceForegroundText ? 'dark:text-secondary-foreground' : ''}"
	data-testid="models-selector"
	disabled={disabled || modelsStore.updating}
	onclick={open}
	style="max-width: min(calc(100cqw - 6.5rem), 32rem)"
	type="button"
>
	<ModelsSelectorTriggerIcon class="mr-0.375 size-icon-sm shrink-0" {option} />

	{#if option}
		<ModelId class="min-w-0 overflow-hidden" hideOrgName={!showOrgName} hideQuantization modelId={option.model} />
	{:else}
		<span class="min-w-0 font-medium">Models</span>
	{/if}

	{#if modelsStore.updating}<Loader2 class="h-3 w-3.5 shrink-0 animate-spin" />{/if}
</button>

<!-- a lone model has no picker to hold the reasoning effort: it keeps its own button -->
{#if showReasoning}
	<ChatFormActionReasoning />
{/if}
