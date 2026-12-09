<script lang="ts">
	/**
	 * The Memory screens of the Context tab. First: one row per scope of the notes in the prompt (names and sizes), the read budget of
	 * this run, and the stored parts the model opened. A scope with files opens its own list; the list of stored parts goes to the Memory
	 * page, and so does a file that has a page there. Nothing expands here (rule 22): every row is one tap to somewhere.
	 */
	import ContextLine from './ContextLine.svelte';
	import ContextScreen from './ContextScreen.svelte';
	import { agenticStore } from '#lib/stores/index.ts';
	import { budgetLine, memoryFileHref, openedNodeRows, type MemoryScopeKey, type MemoryScopeRow } from '#lib/utils/context-memory.ts';
	import { memoryLinks } from '#lib/utils/memory-page.ts';

	interface Props {
		convId: string;
		/** Which scope's files to list, or null for the scopes. */
		scope: MemoryScopeKey | null;
		rows: MemoryScopeRow[];
		/** Goes to another page (the drawer closes first). */
		onnavigate: (href: string) => void;
		onback: () => void;
		onscope: (scope: MemoryScopeKey) => void;
	}

	let { convId, onback, onnavigate, onscope, rows, scope }: Props = $props();

	const chosen = $derived(scope ? rows.find((r) => r.key === scope) : undefined);
	const usage = $derived(agenticStore.memoryUsageFor(convId));
	const opened = $derived(openedNodeRows(usage.opened, convId));
</script>

{#if chosen}
	<ContextScreen {onback} subtitle={chosen.line} testid="context-memory-scope" title={chosen.label}>
		<div class="flex flex-col" data-testid="context-memory-files">
			{#each chosen.files as file (`${file.scope}/${file.file}`)}
				{@const href = memoryFileHref(file.scope, file.file, convId)}

				<ContextLine exact={file.exact} label={file.file} line={file.line || (href ? 'Open it in Memory' : '')} onopen={href ? () => onnavigate(href) : undefined} testid="context-memory-file-{file.scope}-{file.file}" tokens={file.tokens} />
			{/each}
		</div>
	</ContextScreen>
{:else}
	<ContextScreen {onback} subtitle="What the model remembers, and what it has opened" testid="context-memory" title="Memory">
		<div class="flex flex-col" data-testid="context-memory-scopes">
			{#each rows as row (row.key)}
				<ContextLine exact={row.exact} label={row.label} line={row.line} onopen={row.key === 'tree' ? () => onnavigate(memoryLinks.chat(convId)) : () => onscope(row.key)} testid="context-memory-scope-{row.key}" tokens={row.tokens} />
			{:else}
				<p class="px-1 py-2 text-body-sm text-muted-foreground" data-testid="context-memory-none">No notes yet. They appear as the chat goes on.</p>
			{/each}
		</div>

		<div class="flex flex-col gap-1" data-testid="context-memory-budget-section">
			<h3 class="px-1 text-caption font-medium tracking-wide text-muted-foreground uppercase">This run</h3>

			<p class="px-1 text-body-sm" data-testid="context-memory-budget">{budgetLine(usage)}</p>

			{#each opened as node (node.id)}
				<ContextLine label={node.label} line="Opened by the model" onopen={() => onnavigate(node.href)} testid="context-memory-opened-{node.id}" />
			{:else}
				<p class="px-1 text-caption text-muted-foreground" data-testid="context-memory-opened-none">The model has not opened a stored part.</p>
			{/each}
		</div>
	</ContextScreen>
{/if}
