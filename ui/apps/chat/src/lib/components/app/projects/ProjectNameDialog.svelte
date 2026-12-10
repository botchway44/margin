<script lang="ts">
	/**
	 * ONE question: "Name this project". Used to make a project from a chat ("Make this a project"), to start an empty one, and to rename one.
	 * What it commits is said in the description; nothing happens until Create or Save.
	 */
	import * as AlertDialog from '@ggml-org/llama-ui/ui/alert-dialog';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { Input } from '@ggml-org/llama-ui/ui/input';
	import { Label } from '@ggml-org/llama-ui/ui/label';
	import { PROJECT_NAME_MAX_LENGTH } from '#lib/constants/index.ts';
	import { untrack } from 'svelte';

	interface Props {
		open: boolean;
		title: string;
		description: string;
		/** the name to start from (a rename) */
		initial?: string;
		confirmText: string;
		/** a message the last attempt left, shown under the field */
		error?: string;
		busy?: boolean;
		onConfirm: (name: string) => void;
		onCancel: () => void;
	}

	let { busy = false, confirmText, description, error = '', initial = '', onCancel, onConfirm, open, title }: Props = $props();

	let name = $state('');
	let input = $state<HTMLInputElement | null>(null);

	// a fresh name every time it opens
	$effect.pre(() => {
		if (open) untrack(() => (name = initial));
	});

	const canSave = $derived(name.trim().length > 0 && name.trim() !== initial && !busy);
</script>

<AlertDialog.Root onOpenChange={(value) => !value && onCancel()} {open}>
	<AlertDialog.Content
		class="sm:max-w-md"
		data-testid="project-name-dialog"
		onOpenAutoFocus={(event) => {
			event.preventDefault();
			input?.focus();
			input?.select();
		}}
	>
		<AlertDialog.Header>
			<AlertDialog.Title>{title}</AlertDialog.Title>

			<AlertDialog.Description>{description}</AlertDialog.Description>
		</AlertDialog.Header>

		<form
			class="contents"
			onsubmit={(event) => {
				event.preventDefault();

				if (canSave) onConfirm(name.trim());
			}}
		>
			<div class="flex flex-col gap-2">
				<Label for="project-name">Name</Label>

				<Input bind:ref={input} bind:value={name} autocomplete="off" class="max-lg:min-h-11" data-testid="project-name-input" id="project-name" maxlength={PROJECT_NAME_MAX_LENGTH} placeholder="e.g. Spanish class" />

				{#if error}<p class="text-body-sm text-destructive" data-testid="project-name-error" role="alert">{error}</p>{/if}
			</div>

			<AlertDialog.Footer>
				<AlertDialog.Cancel class="max-lg:min-h-11" type="button">Cancel</AlertDialog.Cancel>

				<Button class="max-lg:min-h-11" data-testid="project-name-confirm" disabled={!canSave} type="submit">{confirmText}</Button>
			</AlertDialog.Footer>
		</form>
	</AlertDialog.Content>
</AlertDialog.Root>
