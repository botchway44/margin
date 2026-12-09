import { messageForFork } from '#lib/utils/fork-message.ts';
import type { DatabaseMessage } from '#lib/types/index.ts';
import { describe, expect, it } from 'vitest';

const node = {
	children: ['x'],
	content: 'summary',
	convId: 'src',
	extra: [],
	id: 'n',
	ledger: '1. read_file a -> ok',
	manifest: 'Earlier parts...\n  n1 title',
	parent: null,
	role: 'user',
	timestamp: 1,
	type: 'compaction'
} as unknown as DatabaseMessage;

describe('a compaction node copied into a fork', () => {
	it('drops the manifest (its notes live in the source chat folder) and keeps the summary and ledger', () => {
		const copy = messageForFork(node, { children: [], convId: 'new', id: 'n2', parent: null }, false);

		expect(copy.manifest).toBeUndefined();
		expect(copy.content).toBe('summary');
		expect(copy.ledger).toBe('1. read_file a -> ok');
		expect(copy.convId).toBe('new');
		expect(node.manifest).toContain('n1');
	});
});
