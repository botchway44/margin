<script lang="ts">
	/** A pin Margin made as the chat went: the outlined pin (the other kind is filled, and every row also says it in words). */
	import PushPinIcon from 'phosphor-svelte/lib/PushPinIcon';

	let { size = 20 }: { size?: number | string } = $props();
</script>

<PushPinIcon {size} weight="regular" />
