<script lang="ts">
	/**
	 * The plain-words question asked before "Always allow running code as you" is saved, from the run-code card and from Assistant access (one text,
	 * one component). Nothing is saved or decided until "Turn on": Cancel, Escape and a click outside all leave everything as it was.
	 */
	import * as AlertDialog from '@ggml-org/llama-ui/ui/alert-dialog';
	import { CODE_CONFIRM_BODY, CODE_CONFIRM_QUESTION, CODE_CONFIRM_TITLE } from '#lib/utils/signed-in-access.ts';

	interface Props {
		open: boolean;
		onConfirm: () => void;
		onCancel: () => void;
	}

	let { onCancel, onConfirm, open }: Props = $props();
</script>

<AlertDialog.Root onOpenChange={(next) => { if (!next && open) onCancel(); }} {open}>
	<AlertDialog.Content data-testid="signedin-code-confirm">
		<AlertDialog.Header>
			<AlertDialog.Title>{CODE_CONFIRM_TITLE}</AlertDialog.Title>

			<AlertDialog.Description>
				{CODE_CONFIRM_BODY}

				<span class="mt-2 block font-medium text-foreground">{CODE_CONFIRM_QUESTION}</span>
			</AlertDialog.Description>
		</AlertDialog.Header>

		<AlertDialog.Footer>
			<AlertDialog.Cancel class="max-md:min-h-11" data-testid="signedin-code-cancel" onclick={onCancel}>Cancel</AlertDialog.Cancel>

			<AlertDialog.Action class="max-md:min-h-11" data-testid="signedin-code-turn-on" onclick={onConfirm}>Turn on</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
