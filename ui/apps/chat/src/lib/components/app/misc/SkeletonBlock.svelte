<script lang="ts">
	/** A placeholder while data loads: the library's Skeleton (muted, soft pulse) that holds still under reduced motion. */
	import { Skeleton } from '@ggml-org/llama-ui/ui/skeleton';

	let { class: className = '' }: { class?: string } = $props();
</script>

<Skeleton aria-hidden="true" class="motion-reduce:animate-none {className}" data-testid="skeleton" />
