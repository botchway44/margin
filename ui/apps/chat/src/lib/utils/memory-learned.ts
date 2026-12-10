/** Words of the "Learned from your chats" screens, in one place: the one line under the Memory row, who wrote it, and which file a proposal disagrees with. */
import type { Learned, LearnedLine, LearnedProposal, LearnedRun } from '#lib/services/memory-learned.service.ts';
import { whenText } from '#lib/utils/memory-page.ts';

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * The run the screen shows: the newest that did something and was not undone (so Undo steps back through the runs one at a time); when every one was undone, the newest of
 * them, which says so.
 */
export function newestRun(data: Learned): LearnedRun | null {
	const did = data.runs.filter((run) => run.added.length > 0 || run.proposals.length > 0 || run.removed.length > 0);

	return did.find((run) => !run.undone) ?? did[0] ?? null;
}

/** what the person is asked to look at: proposals still waiting, from any run */
export function pendingCount(data: Learned): number {
	return data.pending.length;
}

/** "2 lines added, 1 to decide" - the line under the Memory row and the head of the screen */
export function learnedLine(data: Learned): string {
	const run = newestRun(data);
	const pending = pendingCount(data);

	if (!run) {
		if (data.job?.state === 'waiting') return 'Waiting for your OK on the Scheduled page';

		if (data.job?.state === 'paused') return 'Paused on the Scheduled page';

		return 'Nothing learned yet. It looks at your chats once a day.';
	}

	const parts = [
		run.undone
			? 'Last run undone'
			: run.added.length
				? `${count(run.added.length, 'line')} added`
				: 'Nothing added',
		pending ? `${pending} to decide` : ''
	].filter(Boolean);

	return `${parts.join(', ')} · ${whenText(run.at * 1000)}`;
}

/** who wrote the lines, and whether the person's notes left this computer: always said, never only a colour */
export function writerWords(run: Pick<LearnedRun, 'external' | 'writerLabel'>): string {
	const who = run.writerLabel ?? 'The writer you chose';

	return run.external
		? `Written by ${who}. Your notes left this computer.`
		: `Written by ${who}, on this computer.`;
}

/** which file a proposal disagrees with, in the person's words */
export function againstWords(file: 'rules.md' | 'progress.md' | 'notes.md'): string {
	if (file === 'rules.md') return 'In your rules';

	if (file === 'progress.md') return 'In your progress';

	return 'In what Margin knows about you';
}

/** where a line came from, in one short phrase: the chat's name, and the project when there is one */
export function sourceWords(line: Pick<LearnedLine, 'chatName' | 'project'>): string {
	const chat = line.chatName ? `the chat "${line.chatName}"` : 'a chat you deleted';

	return line.project ? `From ${chat}, in the project ${line.project}` : `From ${chat}`;
}

/** the one line under a proposal's title: why it was not written */
export function whyWords(proposal: Pick<LearnedProposal, 'why' | 'own'>): string {
	if (proposal.why === 'differs') return 'It says something different from what you have, so it was not written.';

	if (proposal.why === 'project') return 'It was learned inside a project, so it was not written for all your chats.';

	if (proposal.why === 'full') return 'What Margin knows about you is full, so it could not be added. Remove a line first, then use this one.';

	if (proposal.why === 'declined') return 'It is like a line you declined or removed before, so it was not written again.';

	if (proposal.own) return 'It says more than your own words did, so it was not written.';

	return 'Only the notes of that chat say it, not your own words, so it was not written.';
}

/** the words under a proposal: whose words the quote is (the person's own, or only the chat's notes, which the chat's model wrote) */
export function quoteWords(line: { own?: boolean; quote: string }): string {
	return `${line.own ? 'You said' : 'Its notes said'}: "${line.quote}"`;
}

/** opened from the built-in job's page under Scheduled? The app routes by the `#` part, so the question mark may sit in the hash, not in the search */
export function cameFromScheduled(url: { hash: string; searchParams: { get: (key: string) => string | null } }, locationHash = ''): boolean {
	return url.searchParams.get('from') === 'scheduled' || /[?&]from=scheduled\b/.test(url.hash) || /[?&]from=scheduled\b/.test(locationHash);
}

/** the changes a person can still undo are the newest ones: said once, plainly */
export function keepWords(keepRuns: number): string {
	return `Only the last ${keepRuns} changes can be undone; older text stays in the file's history.`;
}
