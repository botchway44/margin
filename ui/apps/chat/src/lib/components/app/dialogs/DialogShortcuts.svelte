<script lang="ts">
	/**
	 * Every keyboard shortcut in one list, grouped, read from the ONE registry (constants/shortcut-registry.ts): nothing here is typed by hand,
	 * so a new shortcut appears the day it is registered. Opened with Cmd+/ or from Settings > Keyboard shortcuts.
	 * The dialog is wide (up to 48rem, never wider than the window); the groups sit in two columns of about equal height from lg and in one below it.
	 */
	import * as Dialog from '@ggml-org/llama-ui/ui/dialog';
	import { KeyboardShortcutInfo } from '#lib/components/app/index.ts';
	import { SHORTCUT_GROUPS, SHORTCUTS } from '#lib/constants/shortcut-registry.ts';
	import { uiStore } from '#lib/stores/index.ts';

	/**
	 * The groups dealt into two columns of about the same height (in the registry's order, each into the shorter column), each column
	 * keeping the registry's order. Below lg the columns simply stack. A group never splits across the two.
	 */
	const columns = $derived.by(() => {
		const sized = SHORTCUT_GROUPS.map((group) => ({ group, rows: SHORTCUTS.filter((s) => s.group === group).length }));
		const dealt: (typeof SHORTCUT_GROUPS)[number][][] = [[], []];
		const heights = [0, 0];

		for (const { group, rows } of sized) {
			const side = (heights[0] ?? 0) <= (heights[1] ?? 0) ? 0 : 1;

			dealt[side]?.push(group);
			heights[side] = (heights[side] ?? 0) + rows + 2;
		}

		return dealt.map((groups) => SHORTCUT_GROUPS.filter((g) => groups.includes(g)));
	});
</script>

<Dialog.Root bind:open={uiStore.isShortcutsOpen}>
	<Dialog.Content class="flex max-h-[85dvh] flex-col gap-3 overflow-hidden md:w-[min(48rem,calc(100vw-2rem))] md:max-w-none!" data-testid="shortcuts-dialog">
		<Dialog.Title>Keyboard shortcuts</Dialog.Title>

		<div class="grid min-h-0 flex-1 content-start items-start gap-x-10 overflow-y-auto pr-1 lg:grid-cols-2" data-testid="shortcuts-columns">
			{#each columns as groups, index (index)}
				<div class="flex min-w-0 flex-col gap-5 {index > 0 ? 'mt-5 lg:mt-0' : ''}" data-testid="shortcuts-column">
					{#each groups as group (group)}
						<section>
							<h3 class="mb-1 text-body-sm font-semibold text-muted-foreground">{group}</h3>

							<ul class="flex flex-col">
								{#each SHORTCUTS.filter((s) => s.group === group) as shortcut (shortcut.id)}
									<li class="flex min-h-9 items-center justify-between gap-4 rounded-md px-2 py-1 text-body-sm" data-shortcut={shortcut.id}>
										<span class="min-w-0 truncate">{shortcut.label}</span>

										<KeyboardShortcutInfo keys={shortcut.keys} visible />
									</li>
								{/each}
							</ul>
						</section>
					{/each}
				</div>
			{/each}
		</div>
	</Dialog.Content>
</Dialog.Root>
