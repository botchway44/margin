<script lang="ts">
	/** A pin the person made: the filled pin (the other kind is outlined, and every row also says it in words). */
	import PushPinIcon from 'phosphor-svelte/lib/PushPinIcon';

	let { size = 20 }: { size?: number | string } = $props();
</script>

<PushPinIcon {size} weight="fill" />
