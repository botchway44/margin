<script lang="ts">
	/** A placeholder while data loads: the library's Skeleton (muted, soft pulse) that holds still under reduced motion. */
	import { Skeleton } from '@ggml-org/llama-ui/ui/skeleton';

	let { class: className = '' }: { class?: string } = $props();
</script>

<!-- bg-foreground/10, not the library's bg-accent: on the page colour accent is almost invisible in light mode (read from a screenshot) -->
<Skeleton aria-hidden="true" class="bg-foreground/10 motion-reduce:animate-none {className}" data-testid="skeleton" />
