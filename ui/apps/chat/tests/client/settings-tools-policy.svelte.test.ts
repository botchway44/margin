// Settings > Tools must edit the active conversation policy, not the defaults for future chats.

import SettingsChatToolsTab from '#lib/components/app/settings/SettingsChat/SettingsChatToolsTab.svelte';
import { DatabaseService } from '#lib/services/database.service.ts';
import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
import { toolsStore } from '#lib/stores/tools.svelte.ts';
import type { DatabaseConversation, OpenAIToolDefinition } from '#lib/types/index.ts';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

const TOOL_KEY = 'server:test_tool';
const TOOL: OpenAIToolDefinition = {
	function: { description: '', name: 'test_tool', parameters: {} },
	type: 'function'
};

function setServerTools(definitions: OpenAIToolDefinition[]) {
	(toolsStore as unknown as { _serverTools: OpenAIToolDefinition[] })._serverTools = definitions;
}

afterEach(() => {
	conversationsStore.clearActiveConversation();
	conversationsStore.conversations = [];
	setServerTools([]);
	toolsStore.setToolEnabled(TOOL_KEY, true);
	vi.restoreAllMocks();
});

describe('SettingsChatToolsTab', () => {
	it('keeps a tool change in the active conversation', async () => {
		vi.spyOn(DatabaseService, 'updateConversation').mockResolvedValue(undefined);
		const conversation: DatabaseConversation = {
			currNode: null,
			id: 'conversation-1',
			lastModified: 0,
			name: 'Conversation'
		};

		conversationsStore.activeConversation = conversation;
		conversationsStore.conversations = [conversation];
		setServerTools([TOOL]);
		const screen = render(SettingsChatToolsTab);
		// the store lists its own tool groups next to the one test tool: open every group, then use the row of the test tool
		const triggers = screen.container.querySelectorAll<HTMLElement>('[data-slot="collapsible-trigger"]');

		if (triggers.length === 0) throw new Error('tool group trigger not found');

		for (const trigger of triggers) await trigger.click();

		await tick();

		// the tool's own row is the smallest block that holds its name (a group header's block holds it too, further up)
		const row = Array.from(screen.container.querySelectorAll<HTMLElement>('[role="checkbox"]'))
			.map((checkbox) => checkbox.parentElement?.parentElement)
			.filter((candidate) => candidate?.textContent?.includes('Test tool'))
			.sort((a, b) => (a?.textContent?.length ?? 0) - (b?.textContent?.length ?? 0))[0];
		const enabled = row?.querySelector<HTMLElement>('[role="checkbox"]');

		if (!enabled) throw new Error('the row of the Test tool, with its Enabled checkbox, was not found');

		await enabled.click();
		await tick();

		expect(conversationsStore.activeConversation?.disabledTools).toEqual([TOOL_KEY]);
		expect(toolsStore.isToolEnabled(TOOL_KEY)).toBe(true);
	});
});
