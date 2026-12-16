// The answers of the card "Use your signed-in browser?" are narrowed in the gates (stores/agentic/gates.svelte.ts): once, this chat, or the background browser; never a saved level.
import { ToolPermissionDecision } from '#lib/enums/index.ts';
import { AgenticGates } from '#lib/stores/agentic/gates.svelte.ts';
import { describe, expect, it } from 'vitest';

describe('what a first-use card can answer', () => {
	it.each([
		[ToolPermissionDecision.ONCE, ToolPermissionDecision.ONCE],
		[ToolPermissionDecision.ALLOW_CHAT, ToolPermissionDecision.ALLOW_CHAT],
		[ToolPermissionDecision.DENY, ToolPermissionDecision.DENY],
		[ToolPermissionDecision.ALWAYS, ToolPermissionDecision.ONCE],
		[ToolPermissionDecision.ALWAYS_EVERYTHING, ToolPermissionDecision.ONCE],
		[ToolPermissionDecision.ALLOW_REMOVALS_CHAT, ToolPermissionDecision.ONCE]
	])('%s comes out as %s', async (given, expected) => {
		const gates = new AgenticGates();
		const asked = gates.requestPermission('c1', 'browser_open', '', 't1', undefined, undefined, true, { firstUse: true, host: 'a.com', kind: 'open' });

		gates.resolvePermission('c1', given);

		expect(await asked).toBe(expected);
	});
});
