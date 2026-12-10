/** What the scheduled consolidation changed in me/notes.md (store: me_consolidate_routes.py): the newest runs, the lines still to decide, Undo and the answer to a proposal. */
import { STORE_URL } from './remote-db';
import { storeFailure, storeFetch } from './store-error';
import { createUiToken, UI_TOKEN_HEADER } from '#lib/utils/ui-token.ts';

const uiToken = createUiToken(STORE_URL);

/** one line the run wrote or proposes, with the exact words of the chat note it came from */
export interface LearnedLine {
	id: string;
	text: string;
	quote: string;
	/** `me` for a loose chat, otherwise the id of the project the chat was in */
	scope: string;
	/** the chat it came from, the chat's name ("" when it was deleted) and the project's name (null for a loose chat) */
	chat: string;
	chatName: string;
	project: string | null;
	/** the quote is in the person's own messages or pins (not only in the chat's notes); absent in records written before this was kept */
	own?: boolean;
}

export interface LearnedProposal extends LearnedLine {
	/** what is already there and says something different: which file, and the line; null when nothing is (the line is only not sure) */
	against: { file: 'rules.md' | 'progress.md' | 'notes.md'; line: string } | null;
	/** why it was not written: only the notes say it, it came from a project, it differs from a line, or the file is full */
	why: 'notes' | 'project' | 'differs' | 'full' | 'declined';
	status: 'pending' | 'used' | 'kept';
}

export interface LearnedRun {
	run: string;
	/** seconds since 1970 */
	at: number;
	kind: 'run' | 'proposal' | 'remove';
	writer: string | null;
	/** the words for who wrote it: "Margin's small model", "Claude" */
	writerLabel: string | null;
	/** the person's notes left this computer to be written */
	external: boolean;
	scopes: { scope: string; chats: number }[];
	added: LearnedLine[];
	proposals: LearnedProposal[];
	/** the run changed me/notes.md, so Undo has something to put back */
	wrote: boolean;
	/** seconds since 1970 when it was undone, or null */
	undone: number | null;
	replaced: string | null;
	/** the lines a Remove took out */
	removed: { id: string; text: string }[];
	/** the file was full, so nothing could be added */
	full: boolean;
}

/** one line of what Margin knows about you; quote, chat and run only when a run of the consolidation wrote it */
export interface LearnedNote {
	id: string;
	text: string;
	quote: string | null;
	chat: string | null;
	chatName: string;
	project: string | null;
	scope: string | null;
	run: string | null;
	own?: boolean;
}

export interface LearnedJob {
	id: string;
	state: 'waiting' | 'paused' | 'running' | 'ready';
	approved: boolean;
	enabled: boolean;
	schedule: string;
	nextRun: number | null;
	lastRun: number | null;
	lastStatus: string | null;
	lastAnswer: string;
}

export interface Learned {
	job: LearnedJob | null;
	/** newest first */
	runs: LearnedRun[];
	pending: { run: string; proposal: LearnedProposal }[];
	lines: LearnedNote[];
	file: { exists: boolean; chars: number; max: number };
	/** how many changes can still be undone (older ones are tidied away) */
	keepRuns: number;
}

export async function getLearned(): Promise<Learned> {
	const response = await storeFetch(`${STORE_URL}/api/memory/learned`);

	if (!response.ok) throw await storeFailure(response);

	return (await response.json()) as Learned;
}

async function post(path: string, body: Record<string, string>): Promise<LearnedRun> {
	const response = await storeFetch(`${STORE_URL}/api/memory/${path}`, {
		body: JSON.stringify(body),
		headers: { 'content-type': 'application/json', [UI_TOKEN_HEADER]: await uiToken.get() },
		method: 'POST'
	});

	if (!response.ok) throw await storeFailure(response);

	return (await response.json()) as LearnedRun;
}

/** Puts me/notes.md back to what it was before this run. Throws with the store's words when the file changed since (409). */
export const undoLearned = (run: string) => post('learned-undo', { run });

export const answerLearned = (run: string, proposal: string, answer: 'use' | 'keep') =>
	post('learned-answer', { answer, proposal, run });

/** Takes one line out of me/notes.md as a change of its own, which Undo can put back. */
export const removeLearned = (line: string) => post('learned-remove', { line });
