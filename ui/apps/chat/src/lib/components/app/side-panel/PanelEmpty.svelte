<script lang="ts">
	/** A chat with no tab open (a first-time person, or the last tab closed): the panel is never blank. It offers what + offers, and says where the rest is (docs/plans/panel-tabs.md 1). */
	import { shortcutText } from '#lib/constants/shortcut-registry.ts';
	import { newRows, pick } from '#lib/utils/panel-menu-rows.ts';
	import SquaresFourIcon from 'phosphor-svelte/lib/SquaresFourIcon';
</script>

<div class="flex h-full flex-col items-center justify-center gap-4 p-6" data-testid="panel-empty">
	<div class="flex w-full max-w-64 flex-col gap-1" role="group" aria-label="Open something">
		{#each newRows() as row (row.id)}
			{@const Icon = row.icon}

			{#if row.separatorBefore}<div class="mx-1 my-0.5 h-px bg-border" role="separator"></div>{/if}

			<button class="flex min-h-9 w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-body-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring max-lg:min-h-11" data-testid="panel-empty-{row.id}" onclick={() => pick(row)} type="button">
				<Icon aria-hidden="true" class="shrink-0 text-muted-foreground" size={16} />{row.label}

				{#if row.shortcut}<span class="ml-auto shrink-0 text-caption text-muted-foreground max-lg:hidden">{shortcutText(row.shortcut)}</span>{/if}
			</button>
		{/each}
	</div>

	<p class="flex items-center gap-1.5 text-center text-caption text-muted-foreground">Files, Tasks and Context are under <SquaresFourIcon aria-label="the views button" size={14} /></p>
</div>
