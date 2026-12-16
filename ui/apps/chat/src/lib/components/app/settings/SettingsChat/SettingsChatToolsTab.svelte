<script lang="ts">
	import SettingsChatAgentPointer from './SettingsChatAgentPointer.svelte';
	import SettingsChatOwnMac from './SettingsChatOwnMac.svelte';
	import SettingsChatSearchEngine from './SettingsChatSearchEngine.svelte';
	import { Checkbox } from '@ggml-org/llama-ui/ui/checkbox';
	import * as Collapsible from '@ggml-org/llama-ui/ui/collapsible';
	import * as Select from '@ggml-org/llama-ui/ui/select';
	import { McpServerIdentity, TruncatedText } from '#lib/components/app/index.ts';
	import DisclosureTrigger from '#lib/components/app/misc/DisclosureTrigger.svelte';
	import {
		ICON_CLASS_DEFAULT,
		TOOL_SETTINGS_TEXT,
		TOOL_SHOWN_ARG_PICK
	} from '#lib/constants/index.ts';
	import { useToolSettings } from '#lib/hooks/use-tool-settings.svelte.ts';
	import { conversationsStore, mcpStore, permissionsStore, toolsStore } from '#lib/stores/index.ts';
	import { getToolArgNames, getToolDisplay } from '#lib/utils/index.ts';
	import { SvelteSet } from 'svelte/reactivity';

	const toolSettings = useToolSettings();

	let expandedGroups = new SvelteSet<string>();
	let groups = $derived(toolsStore.toolGroups);

	type Entry = (typeof groups)[number]['tools'][number];

	const allAllowed = (entries: Entry[]) => entries.length > 0 && entries.every((e) => permissionsStore.hasTool(e.key));

	/** Always allow (or stop always allowing) every tool in the list, without asking each time. */
	function setAllowed(entries: Entry[], on: boolean) {
		for (const e of entries) {
			if (on && !permissionsStore.hasTool(e.key)) permissionsStore.allowTool(e.key);

			if (!on && permissionsStore.hasTool(e.key)) permissionsStore.revokeTool(e.key);
		}
	}

	const everyTool = $derived(groups.flatMap((g) => g.tools));

	function toggleExpanded(key: string) {
		if (expandedGroups.has(key)) {
			expandedGroups.delete(key);
		} else {
			expandedGroups.add(key);
		}
	}
</script>

{#if groups.length === 0}
	<div class="py-8 text-center text-body-sm text-muted-foreground">
		{TOOL_SETTINGS_TEXT.NO_TOOLS}
	</div>

	<SettingsChatOwnMac />
{:else}
	<div class="min-w-0 space-y-2">
		<p class="text-body-sm text-muted-foreground">
			{toolSettings.scopeNote}
		</p>

		<label class="flex items-center gap-2 rounded-lg bg-muted/50 px-3 py-2 text-body-sm" data-testid="allow-all-tools">
			<Checkbox checked={allAllowed(everyTool)} onCheckedChange={(on) => setAllowed(everyTool, on === true)} />
			Always allow every tool (never ask before one runs)
		</label>

		<SettingsChatSearchEngine />

		<SettingsChatOwnMac />

		<SettingsChatAgentPointer />

		{#each groups as group (group.key)}
			{@const isExpanded = expandedGroups.has(group.key)}
			<Collapsible.Root onOpenChange={() => toggleExpanded(group.key)} open={isExpanded}>
				<DisclosureTrigger class="rounded-lg px-3 py-2 text-body-sm hover:bg-muted/50" testid="tools-group-trigger">
					<Checkbox
						checked={conversationsStore.preferences.isGroupChecked(group)}
						onCheckedChange={() => void conversationsStore.preferences.toggleGroup(group)}
						onclick={(e) => e.stopPropagation()}
					/>

					{@const faviconUrl = group.serverId ? mcpStore.getServerFavicon(group.serverId) : null}

					<span class="inline-flex min-w-0 items-center gap-1.5 font-medium">
						{#if group.source === 'mcp'}
							<McpServerIdentity
								displayName={group.label}
								{faviconUrl}
								iconClass={ICON_CLASS_DEFAULT}
								iconRounded="rounded-sm"
								showVersion={false}
							/>
						{:else}
							<TruncatedText class="font-medium" text={group.label} />
						{/if}
					</span>

					<span class="ml-auto shrink-0 text-caption text-muted-foreground">
						{group.tools.length} tool{group.tools.length !== 1 ? 's' : ''}
					</span>
				</DisclosureTrigger>

				<Collapsible.Content>
					<!-- a narrow screen scrolls the table inside its own box, so it never widens the page and pushes the group headers' chevrons off the screen -->
					<div class="ml-4 overflow-x-auto border-l border-border/50 pl-2">
						<!-- Header row -->
						<div class="flex min-w-96 items-center gap-2 px-2 py-1 text-caption text-muted-foreground">
							<span class="min-w-0 flex-1">Tool</span>

							<span class="w-16 shrink-0 text-center">Enabled</span>

							<label class="flex w-20 shrink-0 items-center justify-center gap-1 text-center" title="Always allow every tool in this group">
								<Checkbox checked={allAllowed(group.tools)} onCheckedChange={(on) => setAllowed(group.tools, on === true)} />

								<span class="whitespace-nowrap">Allow all</span>
							</label>

							<span
								class="w-32 shrink-0"
								title="The argument a call's line shows when the call has it"
							>
								Shown argument
							</span>
						</div>

						{#each group.tools as entry (entry.key)}
							{@const toolName = entry.definition.function.name}
							{@const display = getToolDisplay(entry)}
							{@const displayLabel = display.label}
							{@const IconComponent = display.icon}
							{@const isEnabled = conversationsStore.preferences.isToolEnabled(entry.key)}
							{@const permissionKey = entry.key}
							{@const isAlwaysAllowed = permissionsStore.hasTool(permissionKey)}
							{@const shownArg = toolSettings.shownArgPick(toolName)}

							<div
								class="flex min-w-96 items-center gap-2 rounded px-2 py-1.5 text-body-sm hover:bg-muted/50"
							>
								<span class="flex min-w-0 flex-1 items-center gap-1.5">
									{#if IconComponent}
										<IconComponent class={ICON_CLASS_DEFAULT} />
									{/if}

									<TruncatedText class="min-w-0" showTooltip={true} text={displayLabel} />
								</span>

								<div class="flex w-16 shrink-0 justify-center">
									<Checkbox
										checked={isEnabled}
										class={ICON_CLASS_DEFAULT}
										onCheckedChange={() =>
											void conversationsStore.preferences.toggleTool(entry.key)}
									/>
								</div>

								<div class="flex w-20 shrink-0 justify-center">
									<Checkbox
										checked={isAlwaysAllowed}
										class={ICON_CLASS_DEFAULT}
										onCheckedChange={() => {
											if (isAlwaysAllowed) {
												permissionsStore.revokeTool(permissionKey);
											} else {
												permissionsStore.allowTool(permissionKey);
											}
										}}
									/>
								</div>

								<div class="w-32 shrink-0">
									<Select.Root
										onValueChange={(value) => toolSettings.setShownArg(toolName, value)}
										type="single"
										value={shownArg}
									>
										<Select.Trigger
											aria-label="Argument shown for {displayLabel}"
											class="h-7 w-full px-2 text-caption"
											size="sm"
										>
											<span class="truncate">
												{shownArg === TOOL_SHOWN_ARG_PICK.DEFAULT
													? TOOL_SETTINGS_TEXT.SHOWN_ARG_DEFAULT
													: toolSettings.shownArgLabel(shownArg)}
											</span>
										</Select.Trigger>

										<Select.Content>
											<Select.Item
												label={toolSettings.shownArgLabel(TOOL_SHOWN_ARG_PICK.DEFAULT)}
												value={TOOL_SHOWN_ARG_PICK.DEFAULT}
											>
												{toolSettings.shownArgLabel(TOOL_SHOWN_ARG_PICK.DEFAULT)}
											</Select.Item>

											<Select.Item
												label={TOOL_SETTINGS_TEXT.SHOWN_ARG_NONE}
												value={TOOL_SHOWN_ARG_PICK.NONE}
											>
												{TOOL_SETTINGS_TEXT.SHOWN_ARG_NONE}
											</Select.Item>

											{#each getToolArgNames(entry.definition) as arg (arg)}
												<Select.Item label={arg} value={arg}>
													<span class="font-mono">{arg}</span>
												</Select.Item>
											{/each}
										</Select.Content>
									</Select.Root>
								</div>
							</div>
						{/each}
					</div>
				</Collapsible.Content>
			</Collapsible.Root>
		{/each}
	</div>
{/if}
