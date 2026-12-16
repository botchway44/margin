/**
 * The approval for the model's board calls, beyond the level of the tool itself (stores/agentic/index.svelte.ts asks this after it has the tool's own level):
 *   - a board_edit that would change the person's OWN shapes (not ones the model added) is asked about at the level of board_remove: Blocked refuses it, Needs approval shows a
 *     card that names the shapes, Always allow lets it run. An edit that only adds, or only changes what the model added, runs at board_edit's own level.
 *   - when the board cannot be looked at, the edit is refused with a plain message (never run as if it touched nothing of the person's).
 *   - a board_remove that asks shows a card for the shapes on the board AT THAT MOMENT, and removes only those (`clear` becomes that list).
 * Either way the grant that comes back is what executeBoardTool checks again when it runs, so a call that skipped this gate still cannot touch the person's shapes.
 */
import { type BoardGrant, editPlanFor, removalPlanFor } from './board-tools.service.ts';
import { connectorPermissions } from '#lib/stores/connector-permissions.svelte.ts';
import { type CallDecision, decideCall } from '#lib/utils/connector-permissions.ts';

export interface BoardGate {
	call: CallDecision;
	grant?: BoardGrant;
	/** the card's question, when the card is about something the tool's name does not say */
	question?: string;
}

const RANK: Record<CallDecision['action'], number> = { ask: 1, refuse: 2, run: 0 };

/** The stricter of two decisions: refuse, then ask, then run. */
export const stricter = (a: CallDecision, b: CallDecision): CallDecision =>
	RANK[b.action] > RANK[a.action] ? b : a;

const EDIT_REFUSED =
	"This board_edit would change the person's own shapes, which counts as taking things off the board, and that is blocked in Connectors. Only move or reword what you added yourself. Do not try again.";

const UNCHECKED =
	"Not done: the board could not be checked just now (it may still be opening), so this board_edit was not run, because it might change the person's own shapes. Try the same call again in a moment.";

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
		if (found.kind === 'unchecked') return { call: { action: 'refuse', message: UNCHECKED } };

		const plan = found.plan;

		const removal = decideCall(
			await connectorPermissions.check('board', 'board_remove', 'changes', signal),
			'board_remove'
		);

		if (removal.action === 'refuse') return { call: { action: 'refuse', message: EDIT_REFUSED } };

		return { call: stricter(own, removal), grant: { editIds: plan.ids }, question: plan.question };
	}

	if (toolName === 'board_remove' && own.action === 'ask') {
		const plan = await removalPlanFor(chat, rawArguments, signal);

		return plan
			? { call: own, grant: { removeIds: plan.ids }, question: plan.question }
			: { call: own };
	}

	return { call: own };
}
