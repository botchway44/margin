<script lang="ts">
	/**
	 * Every keyboard shortcut in one list, grouped, read from the ONE registry (constants/shortcut-registry.ts): nothing here is typed by hand,
	 * so a new shortcut appears the day it is registered. Opened with Cmd+/ or from Settings > Keyboard shortcuts.
	 */
	import * as Dialog from '@ggml-org/llama-ui/ui/dialog';
	import { KeyboardShortcutInfo } from '#lib/components/app/index.ts';
	import { SHORTCUT_GROUPS, SHORTCUTS } from '#lib/constants/shortcut-registry.ts';
	import { uiStore } from '#lib/stores/index.ts';
</script>

<Dialog.Root bind:open={uiStore.isShortcutsOpen}>
	<Dialog.Content class="flex max-h-[85dvh] flex-col gap-3 overflow-hidden md:max-w-lg!" data-testid="shortcuts-dialog">
		<Dialog.Title>Keyboard shortcuts</Dialog.Title>

		<div class="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto pr-1">
			{#each SHORTCUT_GROUPS as group (group)}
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
	</Dialog.Content>
</Dialog.Root>
