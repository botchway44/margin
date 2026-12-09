/**
 * `/pin`, `/pins`, `/unpin`: what the person types, checked before it is sent to the store.
 *
 *   /pin the secret word is BANANA-7731     keeps it          /pins   opens the chat's Memory page and lists them          /unpin 2   drops the second
 * (pins by selection and from a whole message are `services/pin-hand.service.ts`, docs/plans/pins.md slice P3)
 *
 * The pins live in the chat store (`chats/<chat>/pins.jsonl`, docs/plans/pins.md): services/pins.service.ts reads and changes them, and
 * utils/pins-block.ts turns them into the text the model reads. Nothing is kept here except the facts pinned in a new chat BEFORE its first message
 * (`pending`), which are given to the chat when it is created. The old conversation field `pinnedFacts` is not written any more (the store moved it in).
 */
import { cpLength } from './pins-block';
import { MEMORY_LIMITS } from '#lib/constants/memory-limits.constants.ts';

export const MAX_PINNED_FACTS = MEMORY_LIMITS.PINNED_MAX_FACTS;
export const MAX_PINNED_FACT_CHARS = MEMORY_LIMITS.PINNED_MAX_FACT_CHARS;
export const MAX_PINNED_TOTAL_CHARS = MEMORY_LIMITS.PINNED_MAX_TOTAL_CHARS;

// pinned in a new chat before its first message: given to the conversation when it is created
let pending: string[] = [];

export type PinResult = { ok: true; facts: string[] } | { ok: false; reason: string };

export function addFact(current: string[], text: string): PinResult {
	const fact = text.replace(/\s+/g, ' ').trim();

	if (!fact) return { ok: false, reason: 'Say what to pin: /pin the secret word is BANANA-7731' };

	if (cpLength(fact) > MAX_PINNED_FACT_CHARS) {
		return { ok: false, reason: `Too long to pin (${cpLength(fact)} characters, the most is ${MAX_PINNED_FACT_CHARS}).` };
	}

	if (current.includes(fact)) return { ok: false, reason: 'That is already pinned.' };

	if (current.length >= MAX_PINNED_FACTS) {
		return { ok: false, reason: `You can pin ${MAX_PINNED_FACTS} facts. Remove one with /unpin <number>.` };
	}

	const used = pinnedChars(current);

	if (used + cpLength(fact) > MAX_PINNED_TOTAL_CHARS) {
		return { ok: false, reason: `Pinned facts may use ${MAX_PINNED_TOTAL_CHARS} characters in all (${used} used). Remove one with /unpin <number>.` };
	}

	return { facts: [...current, fact], ok: true };
}

/** Characters the pinned facts use together: the second cap, so a few long facts cannot crowd the window. */
export function pinnedChars(facts: string[]): number {
	return facts.reduce((sum, f) => sum + cpLength(f), 0);
}

/** "21 of 30, 4.1k of 6k characters": how full the pins are. */
export function pinsUsage(facts: string[]): string {
	const k = (n: number) => (n >= 1000 ? `${Math.round(n / 100) / 10}k` : String(n));

	return `${facts.length} of ${MAX_PINNED_FACTS}, ${k(pinnedChars(facts))} of ${k(MAX_PINNED_TOTAL_CHARS)} characters`;
}

export type UnpinResult = { ok: true; ids: string[] } | { ok: false; reason: string };

/** Which pins `/unpin <argument>` means: `argument` is the number shown by /pins (1 is the first) or `all`. */
export function unpinTargets(current: { id: string }[], argument: string): UnpinResult {
	const text = argument.trim().toLowerCase();

	if (text === 'all') return { ids: current.map((p) => p.id), ok: true };

	const n = Number(text);

	if (!Number.isInteger(n) || n < 1 || n > current.length) {
		return { ok: false, reason: current.length ? `Say which one: /unpin 1 to ${current.length}, or /unpin all.` : 'Nothing is pinned.' };
	}

	return { ids: [current[n - 1].id], ok: true };
}

export function listFacts(facts: string[]): string {
	return facts.length ? `${facts.map((f, i) => `${i + 1}. ${f}`).join('\n')}\n(${pinsUsage(facts)})` : 'Nothing is pinned. Use /pin <fact>.';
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
