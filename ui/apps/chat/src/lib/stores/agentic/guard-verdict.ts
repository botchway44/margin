/**
 * What to do with one tool call that touches files, given what the chat store said (or did not say) about it.
 *
 * The page cannot see where a path really leads (links, `..`, case): the store can, so the store is the authority. FAIL CLOSED: a judged call
 * (the file tools, the media reader, the shell) never runs without a store verdict. When the store gives none (no answer, 404, an error, slower
 * than the guard's timeout) the call is refused, reads and searches as well as writes. Kept apart from the store of the agentic loop so the rule
 * can be tested with a fake store (C-444 S2).
 */
import { unansweredReason } from '@margin/agent-core';
import type { FolderStatus, GuardAnswer } from '#lib/services/folder-guard.ts';
import type { OutsideRequest } from '#lib/types/index.ts';

/** What the store says about one call that touches files. */
export interface GuardOutcome {
	blocked: string[];
	/** why a refusal is not the private-folder one (the store could not keep the old content of a work file, or could not be reached) */
	reason: string;
	folderGone: { folder: string; status: FolderStatus } | null;
	outside: OutsideRequest | null;
	/** the folder the store judged the call from (the one asked about, else the chat's own work folder): the tool must run from the SAME folder, so relative paths mean what the store judged */
	folder: string | undefined;
}

export interface GuardRequest {
	name: string;
	/** a tool the store judges, or a server tool (the media reader): anything else is not asked about */
	judged: boolean;
	/** the folder the chat works in, when one is open or the page already holds the chat's own (undefined: the store names it) */
	folder: string | undefined;
	/** "Ask before leaving the folder" is on */
	confine: boolean;
	/** the page's own text scan, used only for a tool the store does not judge */
	scan: () => Promise<string[]>;
	ask: () => Promise<GuardAnswer | null>;
}

const CLEAR: GuardOutcome = { blocked: [], folder: undefined, folderGone: null, outside: null, reason: '' };

export async function judgeToolCall(request: GuardRequest): Promise<GuardOutcome> {
	const { folder, name } = request;

	if (!request.judged) return CLEAR;

	const answer = await request.ask();

	if (answer === null) {
		const silent = unansweredReason(name);

		if (silent) return { ...CLEAR, blocked: [name], reason: silent }; // fail closed

		// not a tool the store judges: the old text scan, which needs a folder
		if (!folder || !request.confine) return { ...CLEAR, folder };

		const paths = await request.scan();

		return paths.length
			? { ...CLEAR, outside: { canRemember: false, dirs: [], folder, paths } }
			: CLEAR;
	}

	// a judged tool answered "allow" with no folder named is still the store's verdict: the store said where it judged from
	const where = answer.folder || folder || '';
	const from = where || undefined;

	if (answer.verdict === 'blocked')
		return { ...CLEAR, blocked: answer.blocked, reason: answer.reason };

	if (answer.folderStatus !== 'ok' && answer.folderStatus !== 'none') {
		return { ...CLEAR, folder: from, folderGone: { folder: where, status: answer.folderStatus } };
	}

	if (answer.verdict !== 'ask' || !request.confine) return { ...CLEAR, folder: from };

	const lockedDirs = [...new Set(answer.paths.filter((p) => p.locked).map((p) => p.dir))];

	return {
		...CLEAR,
		folder: from,
		outside: {
			...(lockedDirs.length ? { lockedDirs } : {}),
			canRemember: answer.canRemember,
			dirs: [...new Set(answer.paths.map((p) => p.dir))],
			folder: where,
			paths: answer.paths.map((p) => p.path)
		}
	};
}
