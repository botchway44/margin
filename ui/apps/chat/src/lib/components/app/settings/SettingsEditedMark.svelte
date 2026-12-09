<!-- Marks a setting whose edit is not saved yet: the primary-colour pencil AND the word, never colour alone. -->
<script lang="ts">
	import { Pencil } from '@lucide/svelte';
</script>

<span class="inline-flex items-center gap-1 text-caption text-primary" data-testid="setting-edited">
	<Pencil class="size-icon-xs" />

	Edited
</span>
