<script lang="ts">
	/**
	 * The line under the chat after a hand pin (docs/plans/pins.md section 8): what was pinned, Undo, and Go to message. The pin shape AND the word say what
	 * happened ("Pinned", "Already pinned", "Unpinned"). Margin's own colours, no status colour (a pin is not a health status). It wraps on a phone and
	 * every button is 44px tall. It belongs to the chat it was made in.
	 */
	import { goToMessage, undoPinLine } from '#lib/services/pin-hand.service.ts';
	import { pinLine } from '#lib/stores/pin-line.svelte.ts';
	import { page } from '$app/state';
	import PushPinIcon from 'phosphor-svelte/lib/PushPinIcon';
	import PushPinSlashIcon from 'phosphor-svelte/lib/PushPinSlashIcon';

	const line = $derived(pinLine.line && pinLine.line.conv === page.params.id ? pinLine.line : null);
	const word = $derived(
		line?.kind === 'removed' ? 'Unpinned' : line?.kind === 'duplicate' ? 'Already pinned' : 'Pinned'
	);
	const buttonClass =
		'inline-flex min-h-11 items-center rounded-lg px-3 text-body-sm font-medium underline-offset-2 hover:bg-muted hover:underline';
</script>

{#if line}
	<div
		class="matte-float pointer-events-auto mx-auto mb-2 flex w-full max-w-3xl flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-3 py-1"
		data-kind={line.kind}
		data-testid="pin-line"
		role="status"
	>
		<span class="inline-flex items-center gap-1.5 text-body-sm font-medium">
			{#if line.kind === 'removed'}
				<PushPinSlashIcon aria-hidden="true" size={16} />
			{:else}
				<PushPinIcon aria-hidden="true" size={16} weight="fill" />
			{/if}

			{word}
		</span>

		<span
			class="min-w-0 flex-1 basis-40 truncate text-body-sm text-muted-foreground"
			data-testid="pin-line-text"
			title={line.text}
		>
			“{line.text}”
		</span>

		{#if line.note && line.kind === 'added'}
			<span class="text-caption text-muted-foreground" data-testid="pin-line-note">{line.note}</span
			>
		{/if}

		{#if line.url && line.kind !== 'removed'}
			<span
				class="min-w-0 max-w-full truncate text-caption text-muted-foreground"
				data-testid="pin-line-source">seen on a web page: {line.url}</span
			>
		{/if}

		<span class="flex items-center">
			{#if line.kind === 'added' && line.id}
				<button
					class={buttonClass}
					data-testid="pin-line-undo"
					onclick={() => void undoPinLine()}
					type="button">Undo</button
				>
			{/if}

			{#if line.msg && line.kind !== 'removed'}
				<button
					class={buttonClass}
					data-testid="pin-line-go"
					onclick={() => void goToMessage(line.conv, line.msg!)}
					type="button">Go to message</button
				>
			{/if}
		</span>
	</div>
{/if}
