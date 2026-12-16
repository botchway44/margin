<script lang="ts">
	// the side panel in small: the Board tab and the comment popover next to it
	import AskFloatInput from '#lib/components/app/ask/AskFloatInput.svelte';
	import Board from '#lib/components/app/board/Board.svelte';

	let { chat }: { chat: string } = $props();
</script>

<div data-testid="side-panel" style="position:relative;width:640px;height:480px;margin:10px">
	<Board {chat} />
</div>
<AskFloatInput />
