<script lang="ts">
	import XIcon from '@lucide/svelte/icons/x';
	import { Dialog as DialogPrimitive } from 'bits-ui';
	import { buildPreviewSrcdoc, isBlockedMessage, PREVIEW_BLOCKED_NOTE } from '#lib/explain/preview.ts';
	import { createSandboxFrame } from '#lib/explain/sandbox.ts';

	interface Props {
		open: boolean;
		code: string;
		language: string;
		onOpenChange?: (open: boolean) => void;
	}

	let { code, language, onOpenChange, open = $bindable() }: Props = $props();

	let host = $state<HTMLDivElement | null>(null);
	let blocked = $state(false);

	// The page is shown in the same locked box as an interactive drawing (explain/sandbox.ts, explain/preview.ts): a policy with a fresh
	// nonce (no network, no frames, no forms), one permission, WebRTC removed. See docs/plans/code-preview-csp.md.
	$effect(() => {
		if (!host || !open) return;

		const built = buildPreviewSrcdoc(code);
		const frame = createSandboxFrame(built.srcdoc, document, { kind: 'preview', title: `Preview ${language}` });
		const onMessage = (event: MessageEvent) => {
			if (event.source === frame.contentWindow && isBlockedMessage(event.data)) blocked = true;
		};

		blocked = built.blocked;
		frame.className = 'code-preview-iframe';
		window.addEventListener('message', onMessage);
		host.replaceChildren(frame);

		return () => {
			window.removeEventListener('message', onMessage);
			frame.remove();
			blocked = false;
		};
	});

	function handleOpenChange(nextOpen: boolean) {
		open = nextOpen;

		onOpenChange?.(nextOpen);
	}
</script>

<DialogPrimitive.Root onOpenChange={handleOpenChange} {open}>
	<DialogPrimitive.Portal>
		<DialogPrimitive.Overlay class="code-preview-overlay" />

		<DialogPrimitive.Content class="code-preview-content">
			<div bind:this={host} class="code-preview-host"></div>

			{#if blocked}
				<p class="code-preview-note bg-popover text-popover-foreground" data-testid="code-preview-blocked" role="status">
					{PREVIEW_BLOCKED_NOTE}
				</p>
			{/if}

			<DialogPrimitive.Close
				aria-label="Close preview"
				class="code-preview-close absolute top-4 right-4 border-none bg-transparent text-white opacity-70 mix-blend-difference transition-opacity hover:opacity-100 focus-visible:ring-0 focus-visible:ring-offset-0 focus-visible:outline-none disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-8"
			>
				<XIcon />

				<span class="sr-only">Close preview</span>
			</DialogPrimitive.Close>
		</DialogPrimitive.Content>
	</DialogPrimitive.Portal>
</DialogPrimitive.Root>

<style lang="postcss">
	:global(.code-preview-overlay) {
		position: fixed;
		inset: 0;
		background-color: transparent;
		z-index: 100000;
	}

	:global(.code-preview-content) {
		position: fixed;
		inset: 0;
		top: 0 !important;
		left: 0 !important;
		width: 100dvw;
		height: 100dvh;
		margin: 0;
		padding: 0;
		border: none;
		border-radius: 0;
		background-color: transparent;
		box-shadow: none;
		display: block;
		overflow: hidden;
		transform: none !important;
		z-index: 100001;
	}

	:global(.code-preview-iframe) {
		display: block;
		width: 100dvw;
		height: 100dvh;
		border: 0;
	}

	:global(.code-preview-host) {
		width: 100dvw;
		height: 100dvh;
	}

	:global(.code-preview-note) {
		position: absolute;
		z-index: 100002;
		left: 50%;
		bottom: 1rem;
		max-width: calc(100dvw - 2rem);
		transform: translateX(-50%);
		padding: 0.5rem 0.875rem;
		border: 1px solid var(--border);
		border-radius: 0.5rem;
		font-size: 0.875rem;
		line-height: 1.25rem;
	}

	:global(.code-preview-close) {
		position: absolute;
		z-index: 100002;
	}
</style>
