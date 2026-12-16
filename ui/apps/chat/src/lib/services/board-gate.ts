/**
 * The approval for the model's board calls, beyond the level of the tool itself (stores/agentic/index.svelte.ts asks this after it has the tool's own level):
 *   - a board_edit that would change the person's OWN shapes (not ones the model added) is asked about at the level of board_remove: Blocked refuses it, Needs approval shows a
 *     card that names the shapes, Always allow lets it run. An edit that only adds, or only changes what the model added, runs at board_edit's own level.
 *   - when the board cannot be looked at, the edit is refused with a plain message (never run as if it touched nothing of the person's); a removal that would ask is refused the same way (a card never shows without the ids it freezes).
 *   - a board_remove that asks shows a card for the shapes on the board AT THAT MOMENT, and removes only those (`clear` becomes that list).
 * - "Allow removals in this chat" (stores/board-removals.svelte.ts): for that chat, what would ask at board_remove's level runs with no card. Blocked is decided first and wins; a grant never
 *   skips the look at the board when the call runs (a `clear` then removes what is on the board AT THAT MOMENT, because the person pre-approved removals).
 * Either way the grant that comes back is what executeBoardTool checks again when it runs, so a call that skipped this gate still cannot touch the person's shapes.
 */
import { type BoardGrant, editPlanFor, removalPlanFor, STOPPED } from './board-tools.service.ts';
import { boardRemovals } from '#lib/stores/board-removals.svelte.ts';
import { connectorPermissions } from '#lib/stores/connector-permissions.svelte.ts';
import { ToolPermissionDecision } from '#lib/enums/index.ts';
import { type CallDecision, decideCall } from '#lib/utils/connector-permissions.ts';

export interface BoardGate {
	call: CallDecision;
	grant?: BoardGrant;
	/** the card's question, when the card is about something the tool's name does not say */
	question?: string;
	/** the card is only about board_remove's level, so it also offers "Allow removals in this chat" */
	offersRemovals?: boolean;
}

const RANK: Record<CallDecision['action'], number> = { ask: 1, refuse: 2, run: 0 };

/** The stricter of two decisions: refuse, then ask, then run. */
export const stricter = (a: CallDecision, b: CallDecision): CallDecision =>
	RANK[b.action] > RANK[a.action] ? b : a;

const EDIT_REFUSED =
	"This board_edit would change the person's own shapes, which counts as taking things off the board, and that is blocked in Connectors. Only move or reword what you added yourself. Do not try again.";

const UNCHECKED =
	"Not done: the board could not be checked just now (it may still be opening), so this board_edit was not run, because it might change the person's own shapes. Try the same call again in a moment.";

const REMOVE_UNCHECKED =
	'Not done: the board could not be read just now (it may still be opening), so this board_remove was not run: the card must name exactly the shapes it covers. Try the same call again in a moment.';

/** A call the gate could not look at, as the refusal the model reads: Stop gets the plain stopped line, a board that is unusable says why, the rest says to try again. */
function refusal(
	look: { kind: 'failed' } | { kind: 'reason'; reason: string } | { kind: 'stopped' },
	tryAgain: string
): CallDecision {
	if (look.kind === 'stopped') return { action: 'refuse', message: STOPPED };

	if (look.kind === 'reason') return { action: 'refuse', message: `Not done: ${look.reason}` };

	return { action: 'refuse', message: tryAgain };
}

export async function gateBoardCall(
	toolName: string,
	rawArguments: string,
	chat: string | null,
	own: CallDecision,
	signal?: AbortSignal
): Promise<BoardGate> {
	if (own.action === 'refuse') return { call: own };

	if (toolName === 'board_edit') {
		const found = await editPlanFor(chat, rawArguments, signal);

		if (found.kind === 'none') return { call: own };

		// the board could not be looked at: never let it through as if it touched nothing of the person's
		if (found.kind !== 'found') return { call: refusal(found, UNCHECKED) };

		const plan = found.value;

		const removal = decideCall(
			await connectorPermissions.check('board', 'board_remove', 'changes', signal),
			'board_remove'
		);

		if (removal.action === 'refuse') return { call: { action: 'refuse', message: EDIT_REFUSED } };

		const allowed = removal.action === 'ask' && boardRemovals.allowed(chat);
		const call = stricter(own, allowed ? { action: 'run' } : removal);

		return {
			call,
			grant: { chatRemovals: allowed || undefined, editIds: plan.ids },
			offersRemovals: call.action === 'ask' && own.action === 'run' && removal.action === 'ask' ? true : undefined,
			question: plan.question
		};
	}

	if (toolName === 'board_remove' && own.action === 'ask') {
		// this chat's "Allow removals": no card; the call looks at the board when it runs (a `clear` takes what is there then)
		if (boardRemovals.allowed(chat)) return { call: { action: 'run' }, grant: { chatRemovals: true } };

		const found = await removalPlanFor(chat, rawArguments, signal);

		if (found.kind === 'none') return { call: own };

		// never a card without the frozen ids: an approved `clear` with none would remove whatever is on the board when it runs, shapes drawn after the card included
		if (found.kind !== 'found') return { call: refusal(found, REMOVE_UNCHECKED) };

		return { call: own, grant: { removeIds: found.value.ids }, offersRemovals: true, question: found.value.question };
	}

	return { call: own };
}

/**
 * What the loop does with the answer to a card: "Allow removals in this chat" starts the grant ONLY when this card offered it (a removal card at board_remove's level) and the person is
 * looking at the chat that made the call; on any other card, or for a chat that is not on screen, the same answer counts as Allow once. Every other answer is returned unchanged.
 */
export function settleBoardAnswer(
	gate: BoardGate | null,
	answer: ToolPermissionDecision,
	chat: string,
	activeChat: string | null
): ToolPermissionDecision {
	if (answer !== ToolPermissionDecision.ALLOW_REMOVALS_CHAT) return answer;

	if (gate?.offersRemovals === true && gate.call.action === 'ask' && activeChat === chat) boardRemovals.allow(chat);

	return ToolPermissionDecision.ONCE;
}
