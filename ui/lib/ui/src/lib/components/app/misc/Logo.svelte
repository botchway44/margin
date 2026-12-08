<script>
	// Margin's own mark: the "M" of static/margin-icon.svg, drawn in the text colour.
	// This is not the Llama brand mark (@ggml-org/llama-brand); that is never Margin's identity.
	let { class: className = '', style = '' } = $props();
</script>

<div class={className} {style}>
	<svg viewBox="0 0 512 512" aria-hidden="true">
		<path
			d="M136 376V140L256 292L376 140V376"
			fill="none"
			stroke="currentColor"
			stroke-width="56"
			stroke-linecap="round"
			stroke-linejoin="round"
		/>
	</svg>
</div>

<style>
	div :global(svg) {
		width: var(--size, 1rem);
		height: var(--size, 1rem);
	}
</style>
