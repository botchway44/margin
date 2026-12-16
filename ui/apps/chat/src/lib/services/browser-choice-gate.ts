/**
 * The gate for "Use your signed-in browser?" (docs/plans/browser-choice.md, slice 3). The agentic loop asks it right after decideSignedIn: a page open in the person's
 * signed-in browser that would run silently (Always allow on the saved level) becomes an ask, with `firstUse` set so the card is the sibling SignedInUseCard and
 * not the permission card. Nothing else changes: Blocked, Needs approval and every other call pass through untouched.
 * Its answer is settled here too, and ONLY a card this gate made can start the chat's grant (the same guard as the whiteboard's removals).
 */
import { ToolPermissionDecision } from '#lib/enums/index.ts';
import { type FallbackWhy,hasAppBrowser } from '#lib/services/browser-fallback.ts';
import { connectorPermissions } from '#lib/stores/connector-permissions.svelte.ts';
import { signedInFirstUse } from '#lib/stores/signed-in-first-use.svelte.ts';
import type { AgenticFlowParams } from '#lib/types/agentic.d.ts';
import { firstUseAsk, type FirstUseInput } from '#lib/utils/browser-choice.ts';
import { SIGNED_IN_SOURCE, type SignedInDecision, type SignedInUse } from '#lib/utils/signed-in-access.ts';

export function gateFirstUse(
	toolName: string,
	args: Record<string, unknown> | null,
	use: SignedInUse | null,
	decision: SignedInDecision | null,
	chat: string | null
): { use: SignedInUse | null; decision: SignedInDecision | null } {
	const passed = { decision, use };

	if (!use || use.kind !== 'open') return passed;

	const input: FirstUseInput = {
		chatGranted: signedInFirstUse.allowed(chat, connectorPermissions.changesEpoch),
		decision,
		everything: connectorPermissions.stored?.connectors[SIGNED_IN_SOURCE]?.everything === true,
		hasBridge: hasAppBrowser(),
		toolName,
		userText: chat ? signedInFirstUse.userText(chat) : '',
		where: args?.where
	};

	// a draft chat (no id) has no grant and no typed words, so it asks
	if (!firstUseAsk(input)) return passed;

	return { decision: { action: 'ask' }, use: { ...use, firstUse: true } };
}

/** What the loop does with the answer to a card of this gate. Null: this is not that card, so nothing here applies and the answer is handled as before. */
export function settleFirstUse(
	use: SignedInUse | undefined | null,
	answer: ToolPermissionDecision,
	chat: string,
	activeChat: string | null
): { permission: ToolPermissionDecision; how: 'once' | 'chat' | null; fallbackWhy?: FallbackWhy } | null {
	if (use?.firstUse !== true) return null;

	// Use the background browser: this open runs hidden. It is NOT a rejection of the task (signedInRejected stays as it was).
	if (answer === ToolPermissionDecision.DENY) return { fallbackWhy: 'chose-background', how: null, permission: ToolPermissionDecision.ONCE };

	// "Allow for this chat" starts the grant only for the chat on screen; for a chat in the background it is Allow once. Any other answer is Allow once.
	if (answer === ToolPermissionDecision.ALLOW_CHAT && activeChat === chat) {
		signedInFirstUse.allow(chat, connectorPermissions.changesEpoch);

		return { how: 'chat', permission: ToolPermissionDecision.ONCE };
	}

	return { how: 'once', permission: ToolPermissionDecision.ONCE };
}

/**
 * What the person TYPED in their latest message: the stored message's own `content`. Never the request's parts (attached text files, PDF text, MCP resources, a side-panel
 * selection of a live page, a voice transcript are all put there when the message is normalized): a page could hide "my browser" in any of those. A list that is not the chat's
 * stored messages (no `convId`) gives ''. '' when there is none.
 */
export function typedUserText(messages: AgenticFlowParams['messages']): string {
	const last = messages.findLast((message) => message.role === 'user');

	return last && 'convId' in last && typeof last.content === 'string' ? last.content : '';
}

/** The run-log name of an answer to this card, by what really happened (after the settling: a background chat's "this chat" ran as once, the background browser is not a rejection). */
export function firstUseEvent(settled: NonNullable<ReturnType<typeof settleFirstUse>>): string {
	return settled.fallbackWhy ? 'tool.signed_in_background' : settled.how === 'chat' ? 'tool.signed_in_chat' : 'tool.signed_in_once';
}
