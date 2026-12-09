/**
 * Pinned facts: things the user wants the model to keep word for word, whatever happens to the chat.
 *
 *   /pin the secret word is BANANA-7731     keeps it          /pins   lists them          /unpin 2   drops the second
 *
 * They are stored on the conversation (`pinnedFacts`; the store also copies them once into the chat's `pins.jsonl`, docs/plans/pins.md, and the UI will read them
 * from there in a later slice) and put into the system message of every request, so a compaction can
 * never summarize one away: the system message is not part of what is compacted. (A summary written by a
 * small model lost a planted fact by the third compaction; a pin cannot be lost that way.)
 */
import { MEMORY_LIMITS } from '#lib/constants/memory-limits.constants.ts';

export const MAX_PINNED_FACTS = MEMORY_LIMITS.PINNED_MAX_FACTS;
export const MAX_PINNED_FACT_CHARS = MEMORY_LIMITS.PINNED_MAX_FACT_CHARS;
export const MAX_PINNED_TOTAL_CHARS = MEMORY_LIMITS.PINNED_MAX_TOTAL_CHARS;

const byConversation = new Map<string, string[]>();
// pinned in a new chat before its first message: given to the conversation when it is created
let pending: string[] = [];

export type PinResult = { ok: true; facts: string[] } | { ok: false; reason: string };

export function addFact(current: string[], text: string): PinResult {
	const fact = text.replace(/\s+/g, ' ').trim();

	if (!fact) return { ok: false, reason: 'Say what to pin: /pin the secret word is BANANA-7731' };

	if (fact.length > MAX_PINNED_FACT_CHARS) {
		return { ok: false, reason: `Too long to pin (${fact.length} characters, the most is ${MAX_PINNED_FACT_CHARS}).` };
	}

	if (current.includes(fact)) return { ok: false, reason: 'That is already pinned.' };

	if (current.length >= MAX_PINNED_FACTS) {
		return { ok: false, reason: `You can pin ${MAX_PINNED_FACTS} facts. Remove one with /unpin <number>.` };
	}

	const used = pinnedChars(current);

	if (used + fact.length > MAX_PINNED_TOTAL_CHARS) {
		return { ok: false, reason: `Pinned facts may use ${MAX_PINNED_TOTAL_CHARS} characters in all (${used} used). Remove one with /unpin <number>.` };
	}

	return { ok: true, facts: [...current, fact] };
}

/** Characters the pinned facts use together: the second cap, so a few long facts cannot crowd the window. */
export function pinnedChars(facts: string[]): number {
	return facts.reduce((sum, f) => sum + f.length, 0);
}

/** "21 of 30, 4.1k of 6k characters": how full the pins are. */
export function pinsUsage(facts: string[]): string {
	const k = (n: number) => (n >= 1000 ? `${Math.round(n / 100) / 10}k` : String(n));

	return `${facts.length} of ${MAX_PINNED_FACTS}, ${k(pinnedChars(facts))} of ${k(MAX_PINNED_TOTAL_CHARS)} characters`;
}

/** `argument` is the number shown by /pins (1 is the first) or `all`. */
export function removeFact(current: string[], argument: string): PinResult {
	const text = argument.trim().toLowerCase();

	if (text === 'all') return { ok: true, facts: [] };

	const n = Number(text);

	if (!Number.isInteger(n) || n < 1 || n > current.length) {
		return { ok: false, reason: current.length ? `Say which one: /unpin 1 to ${current.length}, or /unpin all.` : 'Nothing is pinned.' };
	}

	return { ok: true, facts: current.filter((_, i) => i !== n - 1) };
}

export function listFacts(facts: string[]): string {
	return facts.length ? `${facts.map((f, i) => `${i + 1}. ${f}`).join('\n')}\n(${pinsUsage(facts)})` : 'Nothing is pinned. Use /pin <fact>.';
}

export function setPinnedFacts(convId: string, facts: string[] | undefined): void {
	if (facts?.length) byConversation.set(convId, facts);
	else byConversation.delete(convId);
}

export function getPinnedFacts(convId: string | undefined | null): string[] {
	return (convId && byConversation.get(convId)) || [];
}

/** The text that goes into the system message, or '' when nothing is pinned. */
export function pinnedFactsBlock(convId: string | undefined | null): string {
	const facts = getPinnedFacts(convId);

	if (!facts.length) return '';

	return `The user pinned these facts. They are exact: keep them in mind, quote them word for word when they matter, and never change them:\n${facts.map((f) => `- ${f}`).join('\n')}`;
}

export function pendingFacts(): string[] {
	return pending;
}

export function setPendingFacts(facts: string[]): void {
	pending = facts;
}

/** The facts pinned before the chat existed, handed over once. */
export function takePendingFacts(): string[] {
	const taken = pending;

	pending = [];

	return taken;
}
