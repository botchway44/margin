<script lang="ts">
	/** "Ask about this file": the whole text file becomes one card in the chat (docs/plans/select-and-ask.md 3.7). The icon AND the word. */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { askAboutFile } from '#lib/services/ask.service.ts';
	import ChatCircleTextIcon from 'phosphor-svelte/lib/ChatCircleTextIcon';

	interface Props {
		name: string;
		path: string;
		text: string;
		version?: string;
		/** a Word file's words are paragraphs, not lines */
		from?: 'file' | 'docx';
	}

	let { from = 'file', name, path, text, version }: Props = $props();
</script>

<Button
	class="min-h-8 max-lg:min-h-11 gap-1.5 px-2 text-body-sm"
	data-testid="ask-file"
	disabled={!text.trim()}
	onclick={() => void askAboutFile({ from, name, path, text, version })}
	size="sm"
	variant="ghost"
>
	<ChatCircleTextIcon aria-hidden="true" size={16} />

	Ask about this file
</Button>
