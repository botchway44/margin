<script lang="ts">
	/**
	 * A connector's tools in two groups with counts: "Read-only" and "Can change things". Five names per group; "Show all N" goes to the Permissions tab,
	 * which owns the full list and what the assistant may do with each tool (nothing opens inside this list). A server can say a tool only reads, and
	 * may be wrong: the Hint says so.
	 */
	import CountBadge from '#lib/components/app/badges/CountBadge.svelte';
	import Hint from '#lib/components/app/misc/Hint.svelte';
	import { toolGroups, type ToolRow } from '#lib/utils/connector-entries.ts';
	import CaretRightIcon from 'phosphor-svelte/lib/CaretRightIcon';

	interface Props {
		tools: ToolRow[];
		/** a server's "only reads" is its own claim: say so */
		claimed: boolean;
		/** where "Show all" goes: this connector's Permissions tab */
		permissionsHref: string;
	}

	let { claimed, permissionsHref, tools }: Props = $props();

	const FIRST = 5;
	const groups = $derived(toolGroups(tools));
	const sections = $derived([
		{ hint: claimed ? 'These say they only look at things. Margin cannot check that: the server says so itself.' : 'These only look at things.', id: 'reads', rows: groups.reads, title: 'Read-only' },
		{ hint: 'These can create, change or delete things. Anything that is not clearly read-only is listed here.', id: 'changes', rows: groups.changes, title: 'Can change things' }
	]);
</script>

<div class="flex flex-col gap-4" data-testid="connector-tools">
	<p class="text-body-sm text-muted-foreground" data-testid="tools-summary">{tools.length} {tools.length === 1 ? 'tool' : 'tools'}: {groups.summary}.</p>

	{#each sections.filter((s) => s.rows.length > 0) as section (section.id)}
		<div data-testid="tools-{section.id}">
			<div class="flex items-center gap-2 pb-1 text-body-sm font-medium">
				<Hint text={section.hint}>{section.title}</Hint>

				<CountBadge count={section.rows.length} data-testid="tools-{section.id}-count" tone="quiet" />
			</div>

			<ul class="flex flex-col">
				{#each section.rows.slice(0, FIRST) as tool (tool.name)}
					<li class="border-b border-border py-2" data-testid="tool-row">
						<span class="block truncate text-body-sm">{tool.title}</span>

						<span class="block truncate text-caption text-muted-foreground">{tool.description || tool.name}</span>
					</li>
				{/each}
			</ul>

			{#if section.rows.length > FIRST}
				<a class="flex min-h-11 w-full items-center gap-2 text-body-sm text-muted-foreground hover:text-foreground lg:min-h-8" data-testid="tools-{section.id}-all" href={permissionsHref}>
					<span>Show all {section.rows.length}</span>

					<span class="ml-auto flex shrink-0 items-center pl-1"><CaretRightIcon size={16} /></span>
				</a>
			{/if}
		</div>
	{/each}
</div>
