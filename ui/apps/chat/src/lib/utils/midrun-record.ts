/**
 * What is kept of a run's mid-run compaction (midrun-compaction.ts) and its stubbed tool results (context-fit.ts), on the chat's record (`midRun`),
 * so a reload in the middle of a run does not summarize the earlier steps again and does not send old tool results back in full.
 *
 * The record is small and bounded, checked on the way in and on the way out, and holds only what belongs to ONE chat: its id, the id of its last
 * message when it was written (the branch it was written on), the summary of that chat's earlier steps, a fingerprint of the messages the summary replaced,
 * and the keys (tool call id, length, fingerprint of the start) of the tool results stubbed in that chat's own requests. Anything else is dropped on read.
 * Plan: docs/plans/memory-v2.md section 9.1.
 */
import type { ApiChatMessageData } from '#lib/types/index.ts';
import { fingerprint } from './text-fingerprint';

export const RECORD_VERSION = 1;
/** A summary longer than this is not kept (a cut summary would not be the one the run used, so the bytes would differ); the run summarizes again instead. */
export const MAX_SUMMARY_CHARS = 24_000;
export const MAX_STUBBED_KEYS = 400;
export const MAX_KEY_CHARS = 200;

/** The saved mid-run summary. `replaced` counts the messages after the leading system messages that the summary stands in for. */
export interface CompactionRecord {
	replaced: number;
	summary: string;
	prefixHash: string;
}

export interface MidRunRecord {
	v: typeof RECORD_VERSION;
	convId: string;
	/** The chat's last message when this was written: gone from the branch (an edit, a switch of branch) means the record is stale. */
	lastMessageId: string;
	compaction?: CompactionRecord;
	stubbed: string[];
}

function textOf(m: ApiChatMessageData): string {
	if (typeof m.content === 'string') return m.content;

	return (m.content ?? []).map((part) => (typeof part.text === 'string' ? part.text : '\u0001image')).join('\u0000');
}

/** Fingerprint of messages [from, to): their role, tool call ids and text. The messages outside the range do not count (the notes in front change between runs). */
export function replacedHash(messages: ApiChatMessageData[], from: number, to: number): string {
	const parts = messages.slice(from, to).map((m) => {
		const calls = (m.tool_calls ?? []).map((c) => `${c.id ?? ''}:${c.function?.name ?? ''}:${c.function?.arguments ?? ''}`).join(',');

		return `${m.role}\u0002${m.tool_call_id ?? ''}\u0002${calls}\u0002${textOf(m)}`;
	});

	return fingerprint(`${to - from}\u0003${parts.join('\u0003')}`);
}

export function buildRecord(input: { convId: string; lastMessageId: string; compaction?: CompactionRecord | null; stubbed: readonly string[] }): MidRunRecord {
	const keys = input.stubbed.filter((k) => k.length <= MAX_KEY_CHARS).slice(-MAX_STUBBED_KEYS);
	const record: MidRunRecord = { convId: input.convId, lastMessageId: input.lastMessageId, stubbed: keys, v: RECORD_VERSION };

	if (input.compaction && input.compaction.summary.length <= MAX_SUMMARY_CHARS) record.compaction = input.compaction;

	return record;
}

function parseCompaction(raw: object | undefined): CompactionRecord | null {
	if (!raw) return null;

	const replaced = 'replaced' in raw ? raw.replaced : undefined;
	const summary = 'summary' in raw ? raw.summary : undefined;
	const prefixHash = 'prefixHash' in raw ? raw.prefixHash : undefined;

	if (typeof replaced !== 'number' || !Number.isInteger(replaced) || replaced < 1) return null;

	if (typeof summary !== 'string' || !summary.trim() || summary.length > MAX_SUMMARY_CHARS) return null;

	if (typeof prefixHash !== 'string' || !prefixHash || prefixHash.length > 64) return null;

	return { prefixHash, replaced, summary };
}

/** The record a chat row holds, or null for anything that is not one (missing, an old or future version, wrong types, over a cap). Never throws; unknown fields are dropped. */
export function parseRecord(raw: object | null | undefined): MidRunRecord | null {
	try {
		if (!raw || Array.isArray(raw)) return null;

		if (!('v' in raw) || raw.v !== RECORD_VERSION) return null;

		const convId = 'convId' in raw ? raw.convId : undefined;
		const lastMessageId = 'lastMessageId' in raw ? raw.lastMessageId : undefined;

		if (typeof convId !== 'string' || !convId || typeof lastMessageId !== 'string' || !lastMessageId) return null;

		const rawCompaction = 'compaction' in raw && raw.compaction && typeof raw.compaction === 'object' ? raw.compaction : undefined;
		const compaction = parseCompaction(rawCompaction);

		if (rawCompaction && !compaction) return null;

		const rawStubbed = 'stubbed' in raw ? raw.stubbed : [];

		if (!Array.isArray(rawStubbed)) return null;

		const stubbed = rawStubbed.filter((k): k is string => typeof k === 'string' && k.length > 0 && k.length <= MAX_KEY_CHARS).slice(-MAX_STUBBED_KEYS);
		const record: MidRunRecord = { convId, lastMessageId, stubbed, v: RECORD_VERSION };

		if (compaction) record.compaction = compaction;

		return record;
	} catch {
		return null;
	}
}

/** The record only if it belongs to this chat and its last message is still on the chat's branch. */
export function recordFor(record: MidRunRecord | null, convId: string, branch: ReadonlySet<string>): MidRunRecord | null {
	if (!record || record.convId !== convId || !branch.has(record.lastMessageId)) return null;

	return record;
}
