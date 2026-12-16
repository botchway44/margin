/**
 * The gate for "Use your signed-in browser?" (docs/plans/browser-choice.md, slice 3). The agentic loop asks it right after decideSignedIn: a page open in the person's
 * signed-in browser that would run silently (Always allow on the saved level) becomes an ask, with `firstUse` set so the card is the sibling SignedInUseCard and
 * not the permission card. Nothing else changes: Blocked, Needs approval and every other call pass through untouched.
 * Its answer is settled here too, and ONLY a card this gate made can start the chat's grant (the same guard as the whiteboard's removals).
 */
import { ContentPartType, ToolPermissionDecision } from '#lib/enums/index.ts';
import { chatHasAppTab } from '#lib/services/browser.service.ts';
import { type FallbackWhy,hasAppBrowser } from '#lib/services/browser-fallback.ts';
import { connectorPermissions } from '#lib/stores/connector-permissions.svelte.ts';
import { signedInFirstUse } from '#lib/stores/signed-in-first-use.svelte.ts';
import type { ApiChatMessageData } from '#lib/types/api.d.ts';
import { firstUseAsk, type FirstUseInput } from '#lib/utils/browser-choice.ts';
import { SIGNED_IN_SOURCE, type SignedInDecision, type SignedInUse } from '#lib/utils/signed-in-access.ts';

export async function gateFirstUse(
	toolName: string,
	args: Record<string, unknown> | null,
	use: SignedInUse | null,
	decision: SignedInDecision | null,
	chat: string | null,
	signal?: AbortSignal
): Promise<{ use: SignedInUse | null; decision: SignedInDecision | null }> {
	const passed = { decision, use };

	if (!use || use.kind !== 'open') return passed;

	const input: FirstUseInput = {
		chatGranted: signedInFirstUse.allowed(chat, connectorPermissions.changesEpoch),
		chatHasTab: false,
		decision,
		everything: connectorPermissions.stored?.connectors[SIGNED_IN_SOURCE]?.everything === true,
		hasBridge: hasAppBrowser(),
		toolName,
		userText: chat ? signedInFirstUse.userText(chat) : '',
		where: args?.where
	};

	// every cheap rule first; the one read of the chat's tabs only when they all say ask. A draft chat (no id) has no tabs and no grant, so it asks.
	if (!firstUseAsk(input)) return passed;

	if (chat && (await chatHasAppTab(chat, signal)) === true) return passed;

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

/** The person's latest message in the list a run starts with: its text only (their own words; never a tool's result, which has another role). '' when there is none. */
export function latestUserText(messages: readonly ApiChatMessageData[]): string {
	const last = messages.findLast((message) => message.role === 'user');

	if (!last) return '';

	return typeof last.content === 'string' ? last.content : last.content.map((part) => (part.type === ContentPartType.TEXT && typeof part.text === 'string' ? part.text : '')).join(' ');
}
