<script lang="ts">
	/** "Learned from your chats" on the Memory side: the frame around the one shared component. One question on this screen: undo the run? (Each uncertain line opens its own question.) */
	import LearnedChanges from './LearnedChanges.svelte';
	import MemoryFrame from './MemoryFrame.svelte';
	import { memoryLinks } from '#lib/utils/memory-page.ts';
</script>

<MemoryFrame
	crumbs={[{ href: memoryLinks.list(), label: 'Memory' }, { label: 'Learned from your chats' }]}
	subtitle="Lasting facts about you that Margin found in the notes of chats you used lately."
	testid="memory-learned"
	title="Learned from your chats"
>
	<LearnedChanges />
</MemoryFrame>
