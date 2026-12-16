<script lang="ts">
	// the side panel in small: the Board tab and the comment popover next to it
	import AskFloatInput from '#lib/components/app/ask/AskFloatInput.svelte';
	import Board from '#lib/components/app/board/Board.svelte';
	import { askAboutSelection } from '#lib/services/ask.service.ts';
	import { handleShortcutKeydown, onShortcut } from '#lib/shortcuts.ts';
	import { onMount } from 'svelte';

	let { chat }: { chat: string } = $props();

	// the root layout's one key handler, and the one handler of the Ask key (the selection bar binds it in the real page)
	onMount(() => onShortcut('ask-selection', askAboutSelection));
</script>

<svelte:window onkeydown={(event) => handleShortcutKeydown(event, true)} />

<pre
	data-ask-from="file"
	data-ask-part="notes.md"
	data-ask-title="notes.md"
	data-ask-where="notes.md"
	data-testid="words">Some words in the chat to select.</pre>

<div data-testid="side-panel" style="position:relative;width:640px;height:480px;margin:10px">
	<Board {chat} />
</div>
<AskFloatInput />
