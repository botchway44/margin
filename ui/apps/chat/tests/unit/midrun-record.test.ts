import { MessageRole } from '#lib/enums/index.ts';
import type { ApiChatMessageData } from '#lib/types/index.ts';
import {
	MAX_KEY_CHARS,
	MAX_STUBBED_KEYS,
	MAX_SUMMARY_CHARS,
	buildRecord,
	parseRecord,
	recordFor,
	replacedHash
} from '#lib/utils/midrun-record.ts';
import { describe, expect, it } from 'vitest';

const m = (role: string, content: string, extra: object = {}) => ({ content, role, ...extra }) as unknown as ApiChatMessageData;
const compaction = { prefixHash: 'abc', replaced: 4, summary: 'what was done' };

describe('replacedHash', () => {
	const list = [m('system', 's'), m('user', 'a'), m('assistant', 'b'), m('tool', 'c', { tool_call_id: 't1' })];

	it('is the same for the same messages and changes when one word of the replaced part changes', () => {
		expect(replacedHash(list, 1, 4)).toBe(replacedHash([...list], 1, 4));
		expect(replacedHash(list, 1, 4)).not.toBe(replacedHash([list[0], m('user', 'a!'), list[2], list[3]], 1, 4));
		expect(replacedHash(list, 1, 4)).not.toBe(replacedHash([list[0], list[1], list[2], m('tool', 'c', { tool_call_id: 't2' })], 1, 4));
	});

	it('ignores the messages outside the replaced part', () => {
		expect(replacedHash(list, 1, 3)).toBe(replacedHash([m('system', 'other notes'), list[1], list[2], m('user', 'later')], 1, 3));
	});
});

describe('buildRecord', () => {
	it('keeps a summary within the cap and drops one over it (a cut summary would not match the one used)', () => {
		expect(buildRecord({ compaction, convId: 'c', lastMessageId: 'm', stubbed: [] }).compaction).toEqual(compaction);
		expect(buildRecord({ compaction: { ...compaction, summary: 'x'.repeat(MAX_SUMMARY_CHARS + 1) }, convId: 'c', lastMessageId: 'm', stubbed: [] }).compaction).toBeUndefined();
	});

	it('keeps the newest stubbed keys up to the cap and drops over-long keys', () => {
		const keys = Array.from({ length: MAX_STUBBED_KEYS + 50 }, (_, i) => `k${i}`);
		const rec = buildRecord({ convId: 'c', lastMessageId: 'm', stubbed: [...keys, 'y'.repeat(MAX_KEY_CHARS + 1)] });

		expect(rec.stubbed).toHaveLength(MAX_STUBBED_KEYS);
		expect(rec.stubbed.at(-1)).toBe(keys.at(-1));
		expect(JSON.stringify(rec).length).toBeLessThan(MAX_SUMMARY_CHARS + MAX_STUBBED_KEYS * (MAX_KEY_CHARS + 4) + 500);
	});
});

describe('parseRecord never throws and ignores what it does not know', () => {
	const good = buildRecord({ compaction, convId: 'c', lastMessageId: 'm', stubbed: ['a|1|x'] });

	it('reads a record it wrote', () => {
		expect(parseRecord(JSON.parse(JSON.stringify(good)))).toEqual(good);
	});

	it.each([
		['nothing', undefined],
		['null', null],
		['an array', []],
		['an old version', { ...good, v: 0 }],
		['a future version', { ...good, v: 2 }],
		['no conversation', { ...good, convId: undefined }],
		['no last message', { ...good, lastMessageId: '' }],
		['a number summary', { ...good, compaction: { ...compaction, summary: 5 } }],
		['a negative cut', { ...good, compaction: { ...compaction, replaced: -1 } }],
		['a fractional cut', { ...good, compaction: { ...compaction, replaced: 1.5 } }],
		['an empty summary', { ...good, compaction: { ...compaction, summary: '  ' } }],
		['stubbed that is not a list', { ...good, stubbed: 'a' }],
		['a huge summary', { ...good, compaction: { ...compaction, summary: 'x'.repeat(MAX_SUMMARY_CHARS + 1) } }]
	])('returns null for %s', (_name, raw) => {
		expect(parseRecord(raw as object | null | undefined)).toBeNull();
	});

	it('drops stubbed entries that are not short strings, keeps the rest', () => {
		const rec = parseRecord({ ...good, stubbed: ['ok', 7, null, 'z'.repeat(MAX_KEY_CHARS + 1), 'ok2'] });

		expect(rec?.stubbed).toEqual(['ok', 'ok2']);
	});

	it('keeps only the known fields, so nothing else can ride along', () => {
		const rec = parseRecord({ ...good, otherChat: 'secret text', compaction: { ...compaction, extra: 'secret' } });

		expect(JSON.stringify(rec)).not.toContain('secret');
	});
});

describe('recordFor', () => {
	const rec = buildRecord({ compaction, convId: 'c1', lastMessageId: 'm9', stubbed: [] });

	it('returns the record only for its own chat and a last message still on the branch', () => {
		expect(recordFor(rec, 'c1', new Set(['m1', 'm9']))).toEqual(rec);
		expect(recordFor(rec, 'c2', new Set(['m9']))).toBeNull();
		expect(recordFor(rec, 'c1', new Set(['m1']))).toBeNull();
		expect(recordFor(null, 'c1', new Set(['m9']))).toBeNull();
	});
});

void MessageRole;
