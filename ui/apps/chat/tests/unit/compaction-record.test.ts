import { MessageRole, MessageType } from '#lib/enums/index.ts';
import type { DatabaseMessage } from '#lib/types/index.ts';
import { afterRecord, beforeRecord, lastCompactedText } from '#lib/utils/compaction-record.ts';
import { describe, expect, it } from 'vitest';

const node = (extra: Partial<DatabaseMessage> = {}): DatabaseMessage =>
	({ children: [], content: 'summary', convId: 'c', id: 'n', parent: null, role: MessageRole.ASSISTANT, timestamp: Date.now() - 1000, type: MessageType.COMPACTION, ...extra }) as DatabaseMessage;

describe('recording tokens before and after a compaction (beside `kept`)', () => {
	it('before: the real size the last reply reported when there is one, else the estimate (marked)', () => {
		expect(beforeRecord(21000, 19000)).toEqual({ contextApproximate: false, contextBefore: 21000 });
		expect(beforeRecord(null, 19000)).toEqual({ contextApproximate: true, contextBefore: 19000 });
	});

	it('after: the size the re-encoded summary left; an estimate marks the pair as approximate', () => {
		expect(afterRecord(4000, false, false)).toEqual({ contextAfter: 4000, contextApproximate: false });
		expect(afterRecord(4000, true, false)).toEqual({ contextAfter: 4000, contextApproximate: true });
		expect(afterRecord(4000, false, true)).toEqual({ contextAfter: 4000, contextApproximate: true });
	});
});

describe('the "Last compacted" line', () => {
	it('shows when, then tokens before and after, then the steps kept', () => {
		const text = lastCompactedText(node({ contextAfter: 4000, contextBefore: 21000, kept: 3 }));

		expect(text).toMatch(/^Last compacted Today \d/);
		expect(text).toContain('21K before, 4K after');
		expect(text).toContain('3 steps kept as written');
	});

	it('marks estimated numbers "about"', () => {
		expect(lastCompactedText(node({ contextAfter: 4000, contextApproximate: true, contextBefore: 21000 }))).toContain('about 21K before, about 4K after');
	});

	it('an old compaction (no numbers recorded) shows only the time, and nothing is invented', () => {
		const text = lastCompactedText(node({ kept: 1 }));

		expect(text).not.toMatch(/before|after|about/);
		expect(text).toMatch(/^Last compacted Today/);
	});

	it('only one number recorded (the second is still being counted): says what is known', () => {
		expect(lastCompactedText(node({ contextBefore: 21000 }))).toContain('21K before');
		expect(lastCompactedText(node({ contextBefore: 21000 }))).not.toContain('after');
	});
});
